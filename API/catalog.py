"""
Card identification and catalog lookups.

"Scan to add" works in two steps:
  1. Claude Haiku reads the front photo and returns what's printed on the card:
     name, number ("92" of "92/102"), set size ("102"), year, and so on.
  2. TCGdex (a free Pokémon card database) is searched for cards with that name and number.
     Each match gets a score; the set size and year break ties between sets that reuse a number.
The app shows the top matches and the user taps the right one.

TCGdex asks users to cache, so every TCGdex answer is kept in memory for a day.
"""
import json
import re
import time
from typing import Dict, List, Optional

import anthropic
import httpx

import settings

# ── TCGdex ─────────────────────────────────────────────────────────────────────
_http = httpx.Client(timeout=15, headers={"User-Agent": "GradeScan/2.0"})
_cache: Dict[str, tuple] = {}      # url+params -> (time saved, data)
CACHE_SECONDS = 24 * 3600


def _get(path: str, params: Optional[dict] = None):
    key = path + json.dumps(params or {}, sort_keys=True)
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < CACHE_SECONDS:
        return hit[1]
    r = _http.get(f"{settings.TCGDEX_URL}{path}", params=params)
    data = None if r.status_code == 404 else r.raise_for_status().json()
    _cache[key] = (time.time(), data)
    if len(_cache) > 5000:            # keep memory bounded: forget the oldest entries
        for k in sorted(_cache, key=lambda k: _cache[k][0])[:1000]:
            del _cache[k]
    return data


def card_details(card_id: str) -> Optional[dict]:
    """Full TCGdex card, trimmed to what the app needs."""
    c = _get(f"/cards/{card_id}")
    if not c:
        return None
    s = c.get("set") or {}
    count = (s.get("cardCount") or {}).get("official")
    prices = {}
    tcgplayer = (c.get("pricing") or {}).get("tcgplayer") or {}
    for variant, p in tcgplayer.items():
        if isinstance(p, dict) and p.get("marketPrice") is not None:
            prices[variant] = p["marketPrice"]
    variants = [v for v, on in (c.get("variants") or {}).items() if on]
    return {
        "catalog_id": c["id"],
        "name": c.get("name"),
        "set_id": s.get("id"),
        "set_name": s.get("name"),
        "number": c.get("localId"),
        "set_total": str(count) if count else None,
        "rarity": c.get("rarity"),
        "variants": variants,
        "image_url": f"{c['image']}/high.webp" if c.get("image") else None,
        "market_prices_usd": prices,     # TCGplayer market price per variant, e.g. {"holofoil": 120.13}
    }


def search(name: str, number: Optional[str] = None, limit: int = 20, set_name: Optional[str] = None) -> List[dict]:
    """Search TCGdex by name, optionally narrowed by card number and part of the set name
    (e.g. "30th" or "celebrations"). Returns brief results."""
    params = {"name": name, "pagination:page": 1, "pagination:itemsPerPage": limit}
    if number:
        params["localId"] = number
    if set_name:
        params["set.name"] = f"like:{set_name}"
    results = _get("/cards", params) or []
    for r in results:
        if r.get("image"):
            r["image_url"] = f"{r['image']}/low.webp"
    return results


def _same_number(a: Optional[str], b: Optional[str]) -> bool:
    """'004' and '4' are the same card number; 'TG12' must match exactly."""
    if not a or not b:
        return False
    a, b = a.strip().upper(), b.strip().upper()
    return a == b or (a.isdigit() and b.isdigit() and int(a) == int(b))


def match_cards(printed: dict, limit: int = 3) -> List[dict]:
    """Find the catalog cards that best fit what Haiku read off the card."""
    name = (printed.get("name") or "").strip()
    number = (printed.get("number") or "").strip()
    total = (printed.get("set_total") or "").strip()
    if not name:
        return []

    # TCGdex's localId filter matches partially ("11" also finds "119"), so check numbers exactly here
    briefs = search(name, number.lstrip("0") or number) if number else []
    briefs = [b for b in briefs if _same_number(b.get("localId"), number)]
    if not briefs:                                   # no number or no hit: fall back to name only
        briefs = search(name, limit=10)

    scored = []
    for b in briefs[:8]:
        card = card_details(b["id"])
        if not card:
            continue
        score = 0
        if _same_number(card["number"], number):
            score += 3
        if total and _same_number(card["set_total"], total):
            score += 3
        if card["name"] and card["name"].lower() == name.lower():
            score += 1
        scored.append((score, card))
    scored.sort(key=lambda x: -x[0])
    return [dict(card, match_score=score) for score, card in scored[:limit]]


# ── Reading the card with Claude Haiku ─────────────────────────────────────────
IDENTIFY_PROMPT = (
    "You read Pokémon trading card photos. Report exactly what is printed on the card in the photo. "
    "name: the card's name as printed, without level text (write 'Palkia', not 'Palkia LV.62'), "
    "but keep suffixes that are part of the name such as ex, EX, GX, V, VMAX or VSTAR. "
    "number: the collector number before the slash (from '92/102' write '92'); keep letters such as 'TG12' or 'SWSH050'. "
    "set_total: the number after the slash, or null if there is none. "
    "set_code: the small set code printed near the number on newer cards (for example 'PAL'), or null. "
    "year: the latest copyright year printed at the bottom, or null. "
    "variant_hint: holo if the artwork is holographic, reverse if the rest of the card is holographic, else normal; "
    "unknown if you can't tell. "
    "language: the card's language as a two-letter code. "
    "If something is unreadable, use null instead of guessing."
)

_nullable = {"type": ["string", "null"]}
IDENTIFY_SCHEMA = {
    "type": "object",
    "properties": {
        "name": _nullable,
        "number": _nullable,
        "set_total": _nullable,
        "set_code": _nullable,
        "year": _nullable,
        "variant_hint": {"type": "string", "enum": ["normal", "holo", "reverse", "unknown"]},
        "language": _nullable,
    },
    "required": ["name", "number", "set_total", "set_code", "year", "variant_hint", "language"],
    "additionalProperties": False,
}


def read_card(client: anthropic.Anthropic, image_block: dict) -> dict:
    """Ask Haiku what's printed on the card. Raises RuntimeError with a short reason on failure."""
    try:
        response = client.messages.create(
            model=settings.IDENTIFY_MODEL,
            max_tokens=4000,
            system=IDENTIFY_PROMPT,
            messages=[{"role": "user", "content": [image_block, {"type": "text", "text": "Read this card."}]}],
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": IDENTIFY_SCHEMA}},
        )
    except anthropic.APIStatusError as e:
        print(f"Haiku error {e.status_code}: {e.message}")
        raise RuntimeError(f"API error {e.status_code}")
    except anthropic.APIConnectionError:
        raise RuntimeError("could not reach the API")
    if response.stop_reason != "end_turn":
        raise RuntimeError(f"no answer (stop reason {response.stop_reason})")
    text = next((b.text for b in response.content if b.type == "text"), "{}")
    printed = json.loads(text)
    if printed.get("name"):   # belt and braces: drop level text if Haiku left it in
        printed["name"] = re.sub(r"\s*LV\.?\s*\d+$", "", printed["name"], flags=re.I).strip()
    return printed
