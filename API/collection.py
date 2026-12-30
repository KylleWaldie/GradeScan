"""
Account, collection and PSA-report endpoints. All of them need a logged-in user.

    GET    /me                          account settings
    PATCH  /me                          change settings (training consent, age confirmation)
    DELETE /me                          delete the account, its cards and all its photos

    GET    /collection                  the user's cards, newest first
    POST   /collection                  add a card (from a catalog match, or typed in by hand)
    GET    /collection/{id}             one card with its photos, grading history and PSA report
    PATCH  /collection/{id}             change status (raw / sent_to_psa / graded), variant or notes
    DELETE /collection/{id}             remove a card and its photos
    POST   /collection/{id}/report      report the real PSA grade (cert number + grade)
    GET    /collection/{id}/psa-prices  what PSA slabs of this card are listed for on eBay, by grade

    GET    /cards/search?q=&number=&set=  search the TCGdex catalog (no login needed)

Every query includes user_id, so one user can never see or change another user's cards.
"""
import re
import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import List, Literal, Optional

import boto3
from botocore import UNSIGNED
from botocore.config import Config
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from psycopg import errors as pg_errors
from pydantic import BaseModel, Field

import catalog
import prices
import settings
import storage
from auth import User, require_user
from db import connect, ensure_user
from uploads import read_image

router = APIRouter()


def _card_uuid(card_id: str) -> uuid.UUID:
    try:
        return uuid.UUID(card_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Card not found")


def _get_card(conn, user: User, card_id: str) -> dict:
    card = conn.execute("SELECT * FROM cards WHERE id = %s AND user_id = %s",
                        (_card_uuid(card_id), user.id)).fetchone()
    if not card:
        raise HTTPException(status_code=404, detail="Card not found")
    return card


def _card_out(card: dict, latest_scan: Optional[dict] = None) -> dict:
    """A card as the app sees it: photo keys turned into short-lived links."""
    out = {k: card[k] for k in ("id", "catalog", "catalog_id", "name", "set_id", "set_name", "number", "variant",
                                "image_url", "status", "sent_to_psa_at", "notes", "created_at")}
    out["front_photo_url"] = storage.photo_url(card.get("front_s3_key"))
    out["back_photo_url"] = storage.photo_url(card.get("back_s3_key"))
    if latest_scan is not None:
        out["latest_grade"] = latest_scan.get("final_grade")
        out["latest_grade_low"] = latest_scan.get("grade_low")
        out["latest_grade_high"] = latest_scan.get("grade_high")
    return out


# ── Account ────────────────────────────────────────────────────────────────────
class SettingsUpdate(BaseModel):
    consent_training: Optional[bool] = None
    birth_year_ok: Optional[bool] = None


@router.get("/me")
def get_me(user: User = Depends(require_user)):
    with connect() as conn:
        ensure_user(conn, user.id)
        row = conn.execute("""SELECT u.id, u.consent_training, u.birth_year_ok, u.created_at,
                                     (SELECT count(*) FROM cards c WHERE c.user_id = u.id) AS card_count
                              FROM users u WHERE u.id = %s""", (user.id,)).fetchone()
    return row


@router.patch("/me")
def update_me(body: SettingsUpdate, user: User = Depends(require_user)):
    with connect() as conn:
        ensure_user(conn, user.id)
        if body.consent_training is not None:
            conn.execute("UPDATE users SET consent_training = %s, consent_updated_at = now() WHERE id = %s",
                         (body.consent_training, user.id))
        if body.birth_year_ok is not None:
            conn.execute("UPDATE users SET birth_year_ok = %s WHERE id = %s", (body.birth_year_ok, user.id))
    return get_me(user)


@router.delete("/me")
def delete_me(user: User = Depends(require_user)):
    """Delete everything: photos in S3, the database rows (cards, scans and reports go with the user),
    and the Cognito login itself. App stores require this to be possible from inside the app."""
    photos = storage.delete_prefix(f"users/{user.id}/")
    with connect() as conn:
        conn.execute("DELETE FROM users WHERE id = %s", (user.id,))
    login_deleted = False
    if user.access_token:
        # Cognito lets a user delete their own login with their access token, so no AWS keys are needed.
        # The token needs the aws.cognito.signin.user.admin scope (on by default for Cognito sign-in).
        try:
            boto3.client("cognito-idp", region_name=settings.AWS_REGION,
                         config=Config(signature_version=UNSIGNED)).delete_user(AccessToken=user.access_token)
            login_deleted = True
        except Exception as e:
            print(f"Cognito delete_user failed for {user.id}: {e}")
    return {"deleted": True, "photos_deleted": photos, "login_deleted": login_deleted}


# ── Collection ─────────────────────────────────────────────────────────────────
@router.get("/collection")
def list_collection(status: Optional[Literal["raw", "sent_to_psa", "graded"]] = None,
                    user: User = Depends(require_user)):
    with connect() as conn:
        rows = conn.execute("""
            SELECT c.*, s.final_grade, s.grade_low, s.grade_high, s.front_s3_key AS scan_front_key, r.psa_grade
            FROM cards c
            LEFT JOIN LATERAL (SELECT final_grade, grade_low, grade_high, front_s3_key FROM scans
                               WHERE card_id = c.id ORDER BY created_at DESC LIMIT 1) s ON TRUE
            LEFT JOIN LATERAL (SELECT psa_grade FROM grade_reports
                               WHERE card_id = c.id ORDER BY created_at DESC LIMIT 1) r ON TRUE
            WHERE c.user_id = %s AND (%s::text IS NULL OR c.status = %s)
            ORDER BY c.created_at DESC""", (user.id, status, status)).fetchall()
    out = []
    for row in rows:
        card = _card_out(row, row)
        # No photo from when it was added? Show the latest graded photo instead
        card["front_photo_url"] = card["front_photo_url"] or storage.photo_url(row["scan_front_key"])
        card["psa_grade"] = float(row["psa_grade"]) if row["psa_grade"] is not None else None   # the real grade, if reported
        out.append(card)
    return out


@router.post("/collection", status_code=201)
def add_card(catalog_id: Optional[str] = Form(None),
             name: Optional[str] = Form(None),
             variant: Optional[str] = Form(None),
             notes: Optional[str] = Form(None),
             front: Optional[UploadFile] = File(None),
             back: Optional[UploadFile] = File(None),
             user: User = Depends(require_user)):
    """Add a card. With catalog_id (from /identify or /cards/search) the details come from TCGdex;
    without it, a name is required (for cards the catalog doesn't have)."""
    details = {}
    if catalog_id:
        details = catalog.card_details(catalog_id)
        if not details:
            raise HTTPException(status_code=404, detail="That card isn't in the catalog")
    elif not name:
        raise HTTPException(status_code=400, detail="Send catalog_id or name")
    front_bytes, back_bytes = read_image(front), read_image(back)

    number = details.get("number")
    if number and details.get("set_total"):
        number = f"{number}/{details['set_total']}"
    card_id = uuid.uuid4()
    prefix = storage.card_prefix(user.id, card_id)
    front_key = storage.save_photo(storage.new_name(prefix + "front"), front_bytes)
    back_key = storage.save_photo(storage.new_name(prefix + "back"), back_bytes)

    with connect() as conn:
        ensure_user(conn, user.id)
        card = conn.execute("""
            INSERT INTO cards (id, user_id, catalog, catalog_id, name, set_id, set_name, number, variant,
                               image_url, notes, front_s3_key, back_s3_key)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING *""",
            (card_id, user.id, "tcgdex" if catalog_id else "manual", catalog_id,
             details.get("name") or name, details.get("set_id"), details.get("set_name"), number,
             variant, details.get("image_url"), notes, front_key, back_key)).fetchone()
    return _card_out(card)


@router.get("/collection/{card_id}")
def get_card(card_id: str, user: User = Depends(require_user)):
    with connect() as conn:
        card = _get_card(conn, user, card_id)
        scans = conn.execute("SELECT * FROM scans WHERE card_id = %s ORDER BY created_at DESC",
                             (card["id"],)).fetchall()
        reports = conn.execute("SELECT * FROM grade_reports WHERE card_id = %s ORDER BY created_at DESC",
                               (card["id"],)).fetchall()
    out = _card_out(card, scans[0] if scans else None)
    out["scans"] = [{
        "id": s["id"], "created_at": s["created_at"],
        "final_grade": s["final_grade"], "grade_low": s["grade_low"], "grade_high": s["grade_high"],
        "model_grade": s["model_grade"], "sonnet_grade": s["sonnet_grade"],
        "subscores": {k: s[k] for k in ("centering", "corners", "edges", "surface")} if s["centering"] else None,
        "front_photo_url": storage.photo_url(s["front_s3_key"]),
        "back_photo_url": storage.photo_url(s["back_s3_key"]),
    } for s in scans]
    out["psa_reports"] = [{
        "cert_number": r["cert_number"], "psa_grade": float(r["psa_grade"]), "verified": r["verified"],
        "label_photo_url": storage.photo_url(r["label_photo_s3_key"]), "created_at": r["created_at"],
    } for r in reports]
    if card.get("catalog_id"):
        try:   # live prices; never fail the request because the catalog is slow
            out["market_prices_usd"] = (catalog.card_details(card["catalog_id"]) or {}).get("market_prices_usd")
        except Exception:
            out["market_prices_usd"] = None
    return out


class CardUpdate(BaseModel):
    status: Optional[Literal["raw", "sent_to_psa", "graded"]] = None
    variant: Optional[str] = None
    notes: Optional[str] = Field(None, max_length=2000)


@router.patch("/collection/{card_id}")
def update_card(card_id: str, body: CardUpdate, user: User = Depends(require_user)):
    with connect() as conn:
        card = _get_card(conn, user, card_id)
        if body.status is not None:
            # Remember when it was sent, for the "did you get it graded?" reminder
            conn.execute("""UPDATE cards SET status = %s,
                                sent_to_psa_at = CASE WHEN %s = 'sent_to_psa' THEN coalesce(sent_to_psa_at, now())
                                                      ELSE sent_to_psa_at END
                            WHERE id = %s""", (body.status, body.status, card["id"]))
        if body.variant is not None:
            conn.execute("UPDATE cards SET variant = %s WHERE id = %s", (body.variant, card["id"]))
        if body.notes is not None:
            conn.execute("UPDATE cards SET notes = %s WHERE id = %s", (body.notes, card["id"]))
        card = conn.execute("SELECT * FROM cards WHERE id = %s", (card["id"],)).fetchone()
    return _card_out(card)


@router.delete("/collection/{card_id}")
def delete_card(card_id: str, user: User = Depends(require_user)):
    with connect() as conn:
        card = _get_card(conn, user, card_id)
        conn.execute("DELETE FROM cards WHERE id = %s", (card["id"],))   # scans and reports go with it
    photos = storage.delete_prefix(storage.card_prefix(user.id, card["id"]))
    return {"deleted": True, "photos_deleted": photos}


@router.post("/collection/{card_id}/report", status_code=201)
def report_grade(card_id: str,
                 cert_number: str = Form(...),
                 psa_grade: float = Form(...),
                 label: Optional[UploadFile] = File(None),
                 user: User = Depends(require_user)):
    """The user got the card back from PSA. The cert number makes the report checkable later
    (PSA cert lookup), and a slab can only be reported once."""
    cert = re.sub(r"\D", "", cert_number)
    if not 6 <= len(cert) <= 12:
        raise HTTPException(status_code=400, detail="Enter the PSA cert number from the label (digits only)")
    if not 1 <= psa_grade <= 10 or (psa_grade * 2) % 1:
        raise HTTPException(status_code=400, detail="PSA grades go from 1 to 10 in steps of 0.5")
    label_bytes = read_image(label)
    with connect() as conn:
        card = _get_card(conn, user, card_id)
        label_key = storage.save_photo(storage.new_name(storage.card_prefix(user.id, card["id"]) + "psa-label"),
                                       label_bytes)
        try:
            report = conn.execute("""INSERT INTO grade_reports (card_id, cert_number, psa_grade, label_photo_s3_key)
                                     VALUES (%s, %s, %s, %s) RETURNING *""",
                                  (card["id"], cert, psa_grade, label_key)).fetchone()
        except pg_errors.UniqueViolation:
            raise HTTPException(status_code=409, detail="This cert number has already been reported")
        conn.execute("UPDATE cards SET status = 'graded' WHERE id = %s", (card["id"],))
    return {"cert_number": report["cert_number"], "psa_grade": float(report["psa_grade"]),
            "verified": report["verified"], "card_status": "graded"}


@router.get("/collection/{card_id}/psa-prices")
def psa_prices(card_id: str, user: User = Depends(require_user)):
    """PSA slab prices for the card, from current eBay listings (see prices.py). Kept for 12 hours."""
    with connect() as conn:
        card = _get_card(conn, user, card_id)
    try:
        return prices.psa_prices(card["name"], card["set_name"], card["number"], card["variant"])
    except prices.PricesUnavailable as e:
        print(f"Slab prices failed: {e}")
        raise HTTPException(status_code=503, detail="Slab prices are unavailable right now")
    except Exception as e:      # eBay down or slow: the rest of the card page still works
        print(f"Slab prices failed: {e!r}")
        raise HTTPException(status_code=503, detail="Slab prices are unavailable right now")


# ── Catalog search (no login needed) ───────────────────────────────────────────
@router.get("/cards/search")
def search_cards(q: str, number: Optional[str] = None, set: Optional[str] = None) -> List[dict]:
    """Type-to-search, for when the scan can't identify a card. `set` narrows by part of the set name."""
    if len(q.strip()) < 2:
        raise HTTPException(status_code=400, detail="Type at least 2 letters")
    try:
        results = catalog.search(q.strip(), number.strip() if number else None,
                                 set_name=set.strip() if set and set.strip() else None)
    except Exception as e:
        print(f"TCGdex search failed: {e}")
        raise HTTPException(status_code=502, detail="The card catalog isn't responding; try again")

    # The search list has no set names, and many cards share a name, so look up each result's set
    # (in parallel; TCGdex answers are cached for a day)
    def set_name(r):
        try:
            return (catalog.card_details(r["id"]) or {}).get("set_name")
        except Exception:
            return None
    with ThreadPoolExecutor(max_workers=8) as pool:
        sets = list(pool.map(set_name, results))
    return [{"catalog_id": r["id"], "name": r["name"], "number": r.get("localId"), "set_name": s,
             "image_url": r.get("image_url")} for r, s in zip(results, sets)]
