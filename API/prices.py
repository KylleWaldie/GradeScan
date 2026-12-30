"""
Slab prices: what PSA-graded copies of a card are listed for on eBay right now.

TCGdex only has raw (ungraded) prices, so graded prices come from the eBay Browse API.
eBay's sold-price API is limited to approved partners, so these are current asking prices
("Buy It Now" listings in the US), which run a little above what slabs actually sell for.

How a card's prices are worked out:
  1. One eBay search per card: "<name> <set> PSA", Pokémon single cards only, up to 200 listings.
  2. Each listing title is checked, and listings that aren't this card in a PSA slab are dropped:
     another grader, a lot, a Japanese copy, 1st Edition when the card isn't, another card, and so on.
  3. The grade is read from the title ("PSA 9") and the listings are grouped by grade.
  4. For each grade: the median price, the middle half of prices (25th to 75th percentile) and the count.

The result is kept in memory for 12 hours, so opening a card again costs no eBay call.
eBay allows 5,000 searches a day on a new developer account.
"""
import base64
import re
import statistics
import threading
import time
from typing import Dict, List, Optional
from urllib.parse import quote_plus

import httpx

import settings

TOKEN_URL = "https://api.ebay.com/identity/v1/oauth2/token"
SEARCH_URL = "https://api.ebay.com/buy/browse/v1/item_summary/search"
CATEGORY_ID = "183454"            # CCG Individual Cards
CACHE_SECONDS = 12 * 3600
MIN_LISTINGS = 2                  # fewer listings than this for a grade, and it isn't shown

_http = httpx.Client(timeout=20, headers={"User-Agent": "GradeScan/2.0"})
_token = {"value": None, "expires": 0.0}
_token_lock = threading.Lock()
_cache: Dict[str, tuple] = {}     # search key -> (time saved, result)


class PricesUnavailable(Exception):
    pass


def _access_token() -> str:
    """An application token (no user login needed). Valid for 2 hours; renewed 5 minutes early."""
    with _token_lock:
        if _token["value"] and time.time() < _token["expires"] - 300:
            return _token["value"]
        basic = base64.b64encode(f"{settings.EBAY_CLIENT_ID}:{settings.EBAY_CLIENT_SECRET}".encode()).decode()
        r = _http.post(TOKEN_URL, headers={"Authorization": f"Basic {basic}"},
                       data={"grant_type": "client_credentials", "scope": "https://api.ebay.com/oauth/api_scope"})
        if r.status_code != 200:
            raise PricesUnavailable(f"eBay login failed ({r.status_code})")
        body = r.json()
        _token.update(value=body["access_token"], expires=time.time() + body.get("expires_in", 7200))
        return _token["value"]


# ── Title checks ───────────────────────────────────────────────────────────────
GRADE_RE = re.compile(r"\bPSA\s*(10|[1-9](?:\.5)?)(?![\d.])", re.I)

# Words that mean "not a single graded copy of this card", always
ALWAYS_SKIP = ["lot", "bundle", "proxy", "custom", "orica", "fake", "replica", "you pick", "choose",
               "pick your", "not psa", "psa ready", "candidate", "potential", "regrade", "crossover",
               "bgs", "cgc", "sgc", "beckett", "tag grading", "ace grading", "jumbo", "sealed", "booster",
               "empty", "case only", "slab only", "sticker", "graded card guard"]
LANGUAGES = ["japanese", "japan", "jpn", "jp", "korean", "chinese", "french", "german", "italian",
             "spanish", "portuguese", "dutch", "polish", "thai", "indonesian"]
# Words that mark a different printing. Skipped unless the card's own name, set or variant has them.
PRINTINGS = {
    "1st edition": ["1st edition", "1st ed", "first edition"],
    "shadowless": ["shadowless", "red cheek"],
    "classic collection": ["classic collection", "30th", "25th", "celebrations"],
    "reverse": ["reverse holo", "reverse", "rev foil", "rev holo", "rev.foil", "rev.holo"],
    "promo": ["promo", "prerelease", "pre-release", "staff", "stamped", "w stamp"],
    "error": ["error", "misprint", "miscut"],
}


def _words(text: str) -> List[str]:
    return [w for w in re.split(r"[^a-z0-9]+", text.lower()) if w]


def _has(text: str, phrase: str) -> bool:
    """Whole words only, so "lot" doesn't match "slot" or "Lotad"."""
    return re.search(rf"(?<![a-z0-9]){re.escape(phrase)}(?![a-z0-9])", text) is not None


def _fits(title: str, name: str, number: Optional[str], own_text: str) -> bool:
    t = title.lower()
    if any(_has(t, w) for w in ALWAYS_SKIP + LANGUAGES):
        return False
    if len(set(GRADE_RE.findall(title))) != 1:           # no grade, or two different grades
        return False
    title_words = set(_words(title))
    if not all(w in title_words for w in _words(name)):  # every word of the card's name
        return False
    n = re.escape(name.lower())
    if "&" not in name and re.search(rf"{n}\s*&|&\s*{n}", t):   # "Pikachu & Zekrom GX" is another card
        return False
    for printing, signs in PRINTINGS.items():
        if any(_has(t, s) for s in signs) and not any(_has(own_text, s) for s in signs + [printing]):
            return False
    if number:
        # The card number must be there ("58/102", "#58", "058") if the title has any number like it
        n = number.split("/")[0].strip().lstrip("0") or "0"   # "92/102" -> "92", "014" -> "14"
        if not re.search(rf"(?<![\d.]){'0*' + re.escape(n)}(?![\d.])", title):
            return False
    return True


def _group(items: List[dict], name: str, number: Optional[str], own_text: str) -> Dict[float, List[float]]:
    """Prices of the listings that fit, grouped by the grade in the title."""
    by_grade: Dict[float, List[float]] = {}
    for it in items:
        title = it.get("title") or ""
        price = (it.get("price") or {}).get("value")
        if price and _fits(title, name, number, own_text):
            by_grade.setdefault(float(GRADE_RE.search(title).group(1)), []).append(float(price))
    return by_grade


def _summary(prices: List[float]) -> dict:
    prices = sorted(prices)
    if len(prices) >= 4:
        q = statistics.quantiles(prices, n=4)
        low, high = q[0], q[2]
    else:
        low, high = prices[0], prices[-1]
    return {"median": round(statistics.median(prices), 2), "low": round(low, 2),
            "high": round(high, 2), "count": len(prices)}


def _search(token: str, query: str) -> List[dict]:
    r = _http.get(SEARCH_URL, headers={"Authorization": f"Bearer {token}", "X-EBAY-C-MARKETPLACE-ID": "EBAY_US"},
                  params={"q": query, "category_ids": CATEGORY_ID, "limit": 200,
                          "filter": "buyingOptions:{FIXED_PRICE},priceCurrency:USD,itemLocationCountry:US"})
    if r.status_code == 429:
        raise PricesUnavailable("eBay's daily limit was reached")
    if r.status_code != 200:
        raise PricesUnavailable(f"eBay search failed ({r.status_code})")
    return r.json().get("itemSummaries", [])


def psa_prices(name: str, set_name: Optional[str], number: Optional[str], variant: Optional[str] = None) -> dict:
    """PSA listing prices by grade for one card. Raises PricesUnavailable if eBay can't be asked."""
    if not settings.PRICES_ENABLED:
        raise PricesUnavailable("Slab prices are not configured")
    query = " ".join(p for p in [name, set_name, "PSA"] if p)
    key = f"{query}|{number}|{variant}"
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < CACHE_SECONDS:
        return hit[1]

    own_text = " ".join(p for p in [name, set_name, variant] if p).lower()
    items = _search(_access_token(), query)
    by_grade = _group(items, name, number, own_text)
    if number and not by_grade:
        # Reprint sets have their own number in the catalog ("014") but listings use the number
        # printed on the card ("58/102"), so try again without the number check
        by_grade = _group(items, name, None, own_text)

    grades = [{"grade": g, **_summary(p)} for g, p in sorted(by_grade.items(), reverse=True) if len(p) >= MIN_LISTINGS]
    result = {
        "grades": grades,
        "listings_checked": len(items),
        "source": "eBay Buy It Now listings (US), asking prices",
        "search_url": f"https://www.ebay.com/sch/i.html?_nkw={quote_plus(query)}&_sacat={CATEGORY_ID}&LH_BIN=1",
        "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    _cache[key] = (time.time(), result)
    if len(_cache) > 2000:
        for k in sorted(_cache, key=lambda k: _cache[k][0])[:500]:
            del _cache[k]
    return result
