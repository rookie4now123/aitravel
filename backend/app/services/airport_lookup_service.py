from __future__ import annotations

from functools import lru_cache
import json
import logging
import re
import unicodedata

from app.core.config import BACKEND_DIR

logger = logging.getLogger(__name__)

CITY_IATA_MAP_PATH = BACKEND_DIR / "data" / "city_iata_map.json"
_IATA_PATTERN = re.compile(r"^[A-Z]{3}$")
_DIRECT_IATA_PAREN_PATTERN = re.compile(r"\(([A-Z]{3})\)")
_PAREN_CONTENT_PATTERN = re.compile(r"\([^)]*\)")


@lru_cache(maxsize=1)
def _load_city_iata_map() -> dict[str, list[str]]:
    if not CITY_IATA_MAP_PATH.is_file():
        logger.warning("Static city IATA map not found at %s", CITY_IATA_MAP_PATH)
        return {}

    raw = json.loads(CITY_IATA_MAP_PATH.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        return {}

    loaded: dict[str, list[str]] = {}
    for city_key, raw_codes in raw.items():
        norm_key = " ".join(str(city_key or "").strip().lower().split())
        if not norm_key or not isinstance(raw_codes, list):
            continue
        valid_codes = [
            str(code).strip().upper()
            for code in raw_codes
            if _IATA_PATTERN.fullmatch(str(code).strip().upper())
        ]
        if valid_codes:
            loaded[norm_key] = valid_codes
    return loaded


def normalize_city_lookup_key(city: str) -> str:
    """Normalize a city string (folding diacritics, stripping qualifiers) for IATA map lookup."""
    primary = (city or "").split("→")[0].split("->")[0].strip()
    if not primary:
        return ""
    without_parens = _PAREN_CONTENT_PATTERN.sub(" ", primary)
    city_part = without_parens.split(",")[0].strip()
    if not city_part:
        return ""

    # NFKD does not decompose Polish 'ł'/'Ł', so transliterate before stripping combining marks.
    transliterated = city_part.replace("ł", "l").replace("Ł", "L")
    decomposed = unicodedata.normalize("NFKD", transliterated)
    folded = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return " ".join(folded.strip().lower().split())


def resolve_local_iata_codes(city: str) -> list[str]:
    """Resolve a city label to ordered 3-letter IATA airport codes with zero external API calls."""
    if not city or not isinstance(city, str):
        return []
    primary = city.split("→")[0].split("->")[0].strip()
    if not primary:
        return []

    if _IATA_PATTERN.fullmatch(primary):
        return [primary]

    paren_match = _DIRECT_IATA_PAREN_PATTERN.search(primary)
    if paren_match:
        return [paren_match.group(1)]

    key = normalize_city_lookup_key(city)
    if not key:
        return []

    codes = _load_city_iata_map().get(key)
    return list(codes) if codes else []


def resolve_local_location_id(city: str, allow_multi: bool = True) -> str | None:
    """Return comma-separated metro IATA codes (or primary IATA) when locally mapped."""
    codes = resolve_local_iata_codes(city)
    if not codes:
        return None
    return ",".join(codes) if allow_multi else codes[0]
