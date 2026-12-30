"""
PSA Card Grader API
====================
FastAPI backend that estimates the PSA grade of a Pokemon card from photos.

How a card is graded:
    1. The original model (3 EfficientNet-B0 CNNs averaged, then 50/50 with a
       PCA + random forest) grades the front photo.
    2. Claude Sonnet grades the front and back photos and returns subscores.
    3. The two grades are averaged. If the Sonnet call fails, the original
       model's grade is returned on its own.

Endpoints:
    GET  /          Health check (also says which optional features are switched on)
    POST /grade     Front photo (required) + back photo (optional) -> grade, range, subscores.
                    Logged-in users can send card_id to save the scan to that card in their collection.
    POST /identify  Front photo -> what card it is (Claude Haiku reads it, TCGdex finds matches)
    POST /predict   One photo -> original model only (kept so older app versions keep working)
    Account, collection and PSA-report endpoints: see collection.py

Settings (Space -> Settings -> Variables and secrets):
    ANTHROPIC_API_KEY   secret, required for Sonnet and Haiku
    APP_KEY             secret, optional: if set, requests must send it in the X-App-Key header
    DAILY_LIMIT         variable, optional: Sonnet grades per user/device per day (default 20)
    GLOBAL_DAILY_LIMIT  variable, optional: Sonnet grades per day for everyone (default 300)
    Accounts, database, photo storage and slab prices: see settings.py

Run locally:
    docker compose up      (from the repo folder; see docker-compose.yml)
"""

import base64
import io
import json
import os
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from typing import Dict, List, Optional

import anthropic
import cv2
import joblib
import numpy as np
import torch
import torch.nn as nn
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image
from pydantic import BaseModel
from torchvision.models import efficientnet_b0

import catalog
import settings
import storage
from auth import User, optional_user
from collection import _get_card, router as collection_router
from db import connect, ensure_user
from uploads import read_image

# ── App setup ──────────────────────────────────────────────────────────────────
app = FastAPI(
    title="PSA Card Grader API",
    description="Estimates PSA grades for Pokemon cards with a CNN + random forest ensemble and Claude Sonnet.",
    version="2.0.0",
)

# Allow requests from any origin so the React Native app can connect
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
app.include_router(collection_router)   # /me, /collection, /cards/search


@app.on_event("startup")
def startup():
    storage.ensure_bucket()   # local S3Mock only; does nothing on AWS
    print(f"Accounts: {'on' if settings.ACCOUNTS_ENABLED else 'off'}"
          f"{' (DEV LOGINS ALLOWED)' if settings.DEV_AUTH else ''}, "
          f"photo storage: {'on' if settings.STORAGE_ENABLED else 'off'}, "
          f"slab prices: {'on' if settings.PRICES_ENABLED else 'off'}")

# ── Settings ───────────────────────────────────────────────────────────────────
MODEL_DIR = os.environ.get("MODEL_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "model"))
CNN_FILES = ["cnn_efficientnet_b0.pt", "cnn_efficientnet_b0_v2.pt", "cnn_efficientnet_b0_v3.pt"]
RF_FILE = "rf_model_v2.pkl"
METADATA_FILE = "model_metadata_v2.json"

SONNET_MODEL = "claude-sonnet-5-6"
SONNET_EFFORT = "medium"     # the setting used in the 200-card test
SONNET_MAX_SIDE = 1568       # photos are shrunk to this many pixels on the long side
SONNET_TIMEOUT = 60          # seconds before giving up and using the original model alone

APP_KEY = os.environ.get("APP_KEY")
DAILY_LIMIT = int(os.environ.get("DAILY_LIMIT", "20"))
GLOBAL_DAILY_LIMIT = int(os.environ.get("GLOBAL_DAILY_LIMIT", "300"))

GRADES = list(range(1, 11))
SCORE_KEYS = ["centering", "corners", "edges", "surface", "grade"]   # grade last

SONNET_PROMPT = (
    "You are an expert trading card grader who grades cards the way PSA does, on PSA's 1-10 scale. "
    "You will be shown phone photos of one raw (ungraded, not in a slab) card. "
    "Judge centering, corners, edges and surface from the photos, then give the overall grade PSA would give. "
    "Ignore the background, fingers and lighting; judge only the card. "
    "Use the whole scale: heavily worn or damaged cards get low grades. "
    "Reply with the scores only."
)

# The only output Sonnet may give: five whole numbers from 1 to 10, grade last
SCORE_SCHEMA = {
    "type": "object",
    "properties": {k: {"type": "integer", "enum": GRADES} for k in SCORE_KEYS},
    "required": SCORE_KEYS,
    "additionalProperties": False,
}

# ── Model loading (once, when the server starts) ───────────────────────────────
try:
    with open(os.path.join(MODEL_DIR, METADATA_FILE)) as f:
        metadata = json.load(f)
    IMAGE_SIZE = tuple(metadata["image_size"])
except Exception as e:
    print(f"Could not read {METADATA_FILE}, using 224x224: {e}")
    IMAGE_SIZE = (224, 224)


def load_cnn(path):
    """Rebuild an EfficientNet-B0 with the saved output layer and weights."""
    ckpt = torch.load(path, map_location="cpu", weights_only=True)
    net = efficientnet_b0(weights=None)
    net.classifier = nn.Sequential(nn.Dropout(p=ckpt.get("dropout", 0.3)),
                                   nn.Linear(net.classifier[1].in_features, ckpt["num_classes"]))
    net.load_state_dict(ckpt["state_dict"])
    net.eval()
    mean = torch.tensor(ckpt["mean"]).view(1, 3, 1, 1)
    std = torch.tensor(ckpt["std"]).view(1, 3, 1, 1)
    return net, mean, std


print("Loading models...")
try:
    cnns = [load_cnn(os.path.join(MODEL_DIR, f)) for f in CNN_FILES]
    rf = joblib.load(os.path.join(MODEL_DIR, RF_FILE))
    print(f"Loaded {len(cnns)} CNNs and the random forest")
except Exception as e:
    print(f"Error loading models: {e}")
    cnns, rf = [], None

# One client for both Claude models: Sonnet grades, Haiku identifies cards
claude = None
if os.environ.get("ANTHROPIC_API_KEY"):
    # gzip only: some environments have an old Brotli that breaks the SDK's decoder
    claude = anthropic.Anthropic(timeout=SONNET_TIMEOUT, max_retries=2,
                                 default_headers={"Accept-Encoding": "gzip, deflate"})
else:
    print("ANTHROPIC_API_KEY is not set: /grade will use the original model only, /identify is off")


# Runs the photo model alongside the Sonnet call (2 workers: two grades can overlap)
_workers = ThreadPoolExecutor(max_workers=2)


# ── Usage limits (kept in memory; they reset when the Space restarts) ─────────
usage_lock = threading.Lock()
usage = {"day": date.today(), "total": 0, "per_device": {}, "identify": {}}


def _reset_if_new_day():
    if usage["day"] != date.today():
        usage.update(day=date.today(), total=0, per_device={}, identify={})


def take_sonnet_slot(device: str) -> Optional[str]:
    """Count one Sonnet grade. Returns why it is refused, or None if allowed."""
    with usage_lock:
        _reset_if_new_day()
        if usage["total"] >= GLOBAL_DAILY_LIMIT:
            return "The daily grading limit for the app has been reached"
        if usage["per_device"].get(device, 0) >= DAILY_LIMIT:
            return f"Daily limit of {DAILY_LIMIT} detailed grades reached for this device"
        usage["total"] += 1
        usage["per_device"][device] = usage["per_device"].get(device, 0) + 1
        return None


def take_identify_slot(device: str) -> bool:
    """Count one card identification. False if this user/device is over today's limit."""
    with usage_lock:
        _reset_if_new_day()
        if usage["identify"].get(device, 0) >= settings.IDENTIFY_DAILY_LIMIT:
            return False
        usage["identify"][device] = usage["identify"].get(device, 0) + 1
        return True


def device_key(user: Optional[User], x_device_id: Optional[str], request: Request) -> str:
    """Who the daily limits count against: the account if logged in, else the device ID, else the IP."""
    if user:
        return f"user:{user.id}"
    return x_device_id or (request.client.host if request.client else "unknown")


def check_app_key(x_app_key: Optional[str]):
    if APP_KEY and x_app_key != APP_KEY:
        raise HTTPException(status_code=401, detail="Missing or wrong app key")


# ── Original model ─────────────────────────────────────────────────────────────
def decode(image_bytes: bytes) -> np.ndarray:
    img = cv2.imdecode(np.frombuffer(image_bytes, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Could not read the image")
    return img


def ensemble_probs(img_bgr: np.ndarray) -> np.ndarray:
    """Probability of each grade 1-10: average of the 3 CNNs, then 50/50 with the random forest."""
    if not cnns or rf is None:
        raise HTTPException(status_code=500, detail="Models not loaded")
    img = cv2.cvtColor(cv2.resize(img_bgr, IMAGE_SIZE), cv2.COLOR_BGR2RGB)
    x = torch.from_numpy(img).permute(2, 0, 1).unsqueeze(0).float().div(255)
    with torch.inference_mode():   # no gradient tracking (must be set in the thread that runs the request)
        p_cnn = np.mean([torch.softmax(net((x - mean) / std), dim=1).numpy()[0] for net, mean, std in cnns], axis=0)

    raw = rf.predict_proba(img.reshape(1, -1).astype(np.float32) / 255.0)[0]
    p_rf = np.zeros(len(GRADES))
    for col, grade in enumerate(rf.classes_):    # line the forest's columns up with grades 1-10
        p_rf[int(grade) - 1] = raw[col]
    return 0.5 * p_cnn + 0.5 * p_rf


# ── Sonnet ─────────────────────────────────────────────────────────────────────
def image_block(img_bgr: np.ndarray) -> dict:
    img = Image.fromarray(cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB))
    img.thumbnail((SONNET_MAX_SIDE, SONNET_MAX_SIDE))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=90)
    data = base64.standard_b64encode(buf.getvalue()).decode("utf-8")
    return {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": data}}


def sonnet_scores(front: np.ndarray, back: Optional[np.ndarray]) -> Dict[str, int]:
    """Ask Sonnet for the five scores. Raises RuntimeError with a short reason on any failure."""
    content = [{"type": "text", "text": "Front of the card:"}, image_block(front)]
    if back is not None:
        content += [{"type": "text", "text": "Back of the card:"}, image_block(back)]
    content.append({"type": "text", "text": "Grade this card."})
    try:
        response = claude.messages.create(
            model=SONNET_MODEL,
            max_tokens=16000,
            system=SONNET_PROMPT,
            messages=[{"role": "user", "content": content}],
            output_config={"effort": SONNET_EFFORT, "format": {"type": "json_schema", "schema": SCORE_SCHEMA}},
        )
    except anthropic.APIStatusError as e:
        print(f"Sonnet error {e.status_code}: {e.message}")
        if "credit balance" in str(e.message).lower():
            raise RuntimeError("out of API credits")
        raise RuntimeError(f"API error {e.status_code}")
    except anthropic.APIConnectionError:
        raise RuntimeError("could not reach the API")
    if response.stop_reason != "end_turn":
        raise RuntimeError(f"no scores (stop reason {response.stop_reason})")
    text = next((b.text for b in response.content if b.type == "text"), "")
    scores = json.loads(text)
    return {k: int(scores[k]) for k in SCORE_KEYS}


# ── Responses ──────────────────────────────────────────────────────────────────
class Subscores(BaseModel):
    centering: int
    corners: int
    edges: int
    surface: int


class GradeResponse(BaseModel):
    grade: int                       # the estimate to show
    grade_low: int                   # likely range
    grade_high: int
    model_grade: int                 # original model alone (front photo)
    sonnet_grade: Optional[int]      # Sonnet alone, if it ran
    subscores: Optional[Subscores]   # from Sonnet, if it ran
    used_back: bool
    sonnet_used: bool
    note: Optional[str]              # why Sonnet didn't run, or other caveats
    message: str
    scan_id: Optional[str] = None    # set when the scan was saved to a card in the collection


class PredictionResponse(BaseModel):
    predicted_grade: int
    confidence: float
    grade_probabilities: List[dict]
    message: str


class HealthResponse(BaseModel):
    status: str
    model_loaded: bool
    sonnet_configured: bool
    image_size: List[int]
    accounts_enabled: bool
    storage_enabled: bool
    prices_enabled: bool


class IdentifyResponse(BaseModel):
    printed: dict          # what Haiku read on the card (name, number, set_total, ...)
    matches: List[dict]    # best catalog matches first; empty if nothing fit
    message: str


def save_scan(user: User, card_id: str, front_bytes: bytes, back_bytes: Optional[bytes], result: "GradeResponse"):
    """Logged-in users who send card_id: store the photos and the grade on that card.
    Failures here are logged, never shown: the user still gets their grade."""
    try:
        with connect() as conn:
            ensure_user(conn, user.id)
            card = _get_card(conn, user, card_id)
            consent = conn.execute("SELECT consent_training FROM users WHERE id = %s", (user.id,)).fetchone()
            scan_id = uuid.uuid4()
            prefix = f"{storage.card_prefix(user.id, card['id'])}scans/{scan_id}/"
            front_key = storage.save_photo(prefix + "front.jpg", front_bytes)
            back_key = storage.save_photo(prefix + "back.jpg", back_bytes)
            sub = result.subscores
            conn.execute("""
                INSERT INTO scans (id, card_id, front_s3_key, back_s3_key, model_grade, sonnet_grade, final_grade,
                                   grade_low, grade_high, centering, corners, edges, surface,
                                   model_version, consent_training)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                (scan_id, card["id"], front_key or "", back_key, result.model_grade, result.sonnet_grade,
                 result.grade, result.grade_low, result.grade_high,
                 sub.centering if sub else None, sub.corners if sub else None,
                 sub.edges if sub else None, sub.surface if sub else None,
                 f"ensemble_v2{'+' + SONNET_MODEL if result.sonnet_used else ''}", consent["consent_training"]))
        return str(scan_id)
    except Exception as e:
        print(f"Could not save scan for {user.id}: {e}")
        return None


# ── Endpoints ──────────────────────────────────────────────────────────────────
@app.get("/", response_model=HealthResponse)
def health_check():
    return HealthResponse(status="ok", model_loaded=bool(cnns) and rf is not None,
                          sonnet_configured=claude is not None, image_size=list(IMAGE_SIZE),
                          accounts_enabled=settings.ACCOUNTS_ENABLED, storage_enabled=settings.STORAGE_ENABLED,
                          prices_enabled=settings.PRICES_ENABLED)


@app.post("/grade", response_model=GradeResponse)
def grade(request: Request,
          front: UploadFile = File(...),
          back: Optional[UploadFile] = File(None),
          card_id: Optional[str] = Form(None),
          x_app_key: Optional[str] = Header(None),
          x_device_id: Optional[str] = Header(None),
          user: Optional[User] = Depends(optional_user)):
    """Grade a card from its front photo and, ideally, its back photo.
    Logged in + card_id: the scan is saved to that card in the collection."""
    check_app_key(x_app_key)
    if card_id:
        if not user:
            raise HTTPException(status_code=401, detail="Sign in to save grades to your collection")
        with connect() as conn:       # check the card is theirs before spending a Sonnet call
            _get_card(conn, user, card_id)
    front_bytes = read_image(front)
    if not front_bytes:
        raise HTTPException(status_code=400, detail="Send a photo of the front of the card")
    back_bytes = read_image(back)
    t_start = time.perf_counter()
    front_img = decode(front_bytes)
    back_img = decode(back_bytes) if back_bytes else None

    # The photo model runs in a background thread while Sonnet is asked, so the two overlap
    model_future = _workers.submit(ensemble_probs, front_img)

    scores, note, t_sonnet = None, None, 0.0
    if claude is None:
        note = "Detailed grading is not configured; this is the photo model's estimate only"
    else:
        refused = take_sonnet_slot(device_key(user, x_device_id, request))
        if refused:
            note = refused + "; this is the photo model's estimate only"
        else:
            t0 = time.perf_counter()
            try:
                scores = sonnet_scores(front_img, back_img)
            except Exception as e:
                print(f"Sonnet failed: {e}")
                note = "Detailed grading is unavailable right now; this is the photo model's estimate only"
            t_sonnet = time.perf_counter() - t0

    model_grade = int(model_future.result().argmax()) + 1
    print(f"Graded in {time.perf_counter() - t_start:.1f}s (Sonnet {t_sonnet:.1f}s), "
          f"photos {len(front_bytes) // 1024}+{len(back_bytes or b'') // 1024} KB")

    if scores:
        g = int(np.clip(np.floor((model_grade + scores["grade"]) / 2 + 0.5), 1, 10))
        low = max(1, min(model_grade, scores["grade"], g - 1))
        high = min(10, max(model_grade, scores["grade"], g + 1))
        if back_img is None:
            note = "Add a photo of the back for a more accurate estimate"
    else:
        g = model_grade
        low, high = max(1, g - 2), min(10, g + 2)   # the photo model alone is less certain

    result = GradeResponse(
        grade=g, grade_low=low, grade_high=high,
        model_grade=model_grade,
        sonnet_grade=scores["grade"] if scores else None,
        subscores=Subscores(**{k: scores[k] for k in SCORE_KEYS[:-1]}) if scores else None,
        used_back=back_img is not None and scores is not None,
        sonnet_used=scores is not None,
        note=note,
        message=f"Estimated PSA grade: {g} (likely {low}-{high})",
    )
    if user and card_id:
        result.scan_id = save_scan(user, card_id, front_bytes, back_bytes, result)
    return result


@app.post("/identify", response_model=IdentifyResponse)
def identify(request: Request,
             front: UploadFile = File(...),
             x_app_key: Optional[str] = Header(None),
             x_device_id: Optional[str] = Header(None),
             user: Optional[User] = Depends(optional_user)):
    """Scan to add: which card is this? Returns up to 3 catalog matches for the user to pick from."""
    check_app_key(x_app_key)
    if claude is None:
        raise HTTPException(status_code=503, detail="Card scanning is not configured on this server")
    front_bytes = read_image(front)
    if not front_bytes:
        raise HTTPException(status_code=400, detail="Send a photo of the front of the card")
    img = decode(front_bytes)
    if not take_identify_slot(device_key(user, x_device_id, request)):
        raise HTTPException(status_code=429, detail="Daily scan limit reached; search for the card by name instead")
    try:
        printed = catalog.read_card(claude, image_block(img))
    except Exception as e:
        print(f"Identify failed: {e}")
        raise HTTPException(status_code=502, detail="Couldn't read the card right now; search for it by name instead")
    try:
        matches = catalog.match_cards(printed)
    except Exception as e:
        print(f"TCGdex lookup failed: {e}")
        matches = []
    if matches:
        message = f"Found {matches[0]['name']} ({matches[0]['set_name']} {matches[0]['number']})"
    elif printed.get("name"):
        message = f"Read '{printed['name']}' but couldn't find it in the catalog; search for it by name"
    else:
        message = "Couldn't read the card; try a clearer, closer photo"
    return IdentifyResponse(printed=printed, matches=matches, message=message)


@app.post("/predict", response_model=PredictionResponse)
def predict(file: UploadFile = File(...), x_app_key: Optional[str] = Header(None)):
    """One photo, original model only. Same response as before so older app versions keep working."""
    check_app_key(x_app_key)
    data = read_image(file)
    if not data:
        raise HTTPException(status_code=400, detail="Send a photo")
    probs = ensemble_probs(decode(data))
    grade_probs = sorted(({"grade": g, "probability": round(float(p) * 100, 1)} for g, p in zip(GRADES, probs)),
                         key=lambda x: x["probability"], reverse=True)
    top = grade_probs[0]
    return PredictionResponse(predicted_grade=top["grade"], confidence=top["probability"],
                              grade_probabilities=grade_probs,
                              message=f"Predicted PSA Grade: {top['grade']}")


# ── Run locally (no auto-reload) ───────────────────────────────────────────────
if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=7860)
