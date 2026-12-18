from __future__ import annotations

from collections import OrderedDict
import logging
import re
import threading
from typing import Any
import unicodedata
from urllib.parse import unquote, urlparse

import httpx

from app.core.config import REDIS_MAP_TTL_SECONDS
from app.schemas.trip import Itinerary
from app.services.cache_service import get_cached_json, set_cached_json
from app.services.intercity_service import (
    build_city_viewbox,
    extract_primary_city,
    geocode_city_global,
    haversine_km,
    is_within_city_radius,
    qualify_place_query,
)


logger = logging.getLogger(__name__)

WIKIPEDIA_API_URL = "https://en.wikipedia.org/w/api.php"
NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
USER_AGENT = "TripPlannerAgent/1.0 (https://localhost; travel-planner-backend)"

EXCLUDED_IMAGE_TOKENS = (
    ".svg",
    ".gif",
    "flag_of_",
    "coat_of_arms",
    "locator_map",
    "location_map",
    "blank_map",
    "map_of_",
    "emblem_of_",
    "seal_of_",
    "blason",
    "escudo",
)

_BANNED_FILENAME_WORDS = frozenset(
    {
        "sign",
        "signs",
        "warning",
        "danger",
        "selfie",
        "prohibit",
        "prohibited",
        "logo",
        "logos",
        "icon",
        "icons",
        "flag",
        "flags",
        "map",
        "maps",
        "locator",
        "diagram",
        "diagrams",
        "chart",
        "charts",
        "symbol",
        "symbols",
        "emblem",
        "emblems",
        "seal",
        "seals",
        "stamp",
        "stamps",
        "pictogram",
        "pictograms",
    }
)

_PLACEHOLDER_SPOT_TOKENS = (
    "flexible schedule",
    "free activity",
    "free time",
    "recommended attractions",
    "evening promenade",
    "local bistro",
    "local cuisine",
    "traditional kitchen",
    "local street food",
)

_TITLE_STOP_WORDS = frozenset(
    {
        "the",
        "and",
        "for",
        "with",
        "del",
        "las",
        "los",
        "les",
        "des",
        "von",
        "van",
        "san",
        "saint",
    }
)

_MAX_CITY_DISTANCE_KM = 60.0
_MIN_THUMB_WIDTH = 360
_MIN_THUMB_HEIGHT = 200
_MIN_THUMB_ASPECT_RATIO = 0.65


def _is_placeholder_spot(name: str | None) -> bool:
    lower = (name or "").strip().lower()
    return not lower or any(token in lower for token in _PLACEHOLDER_SPOT_TOKENS)


def _is_placeholder_hotel(name: str | None) -> bool:
    lower = (name or "").strip().lower()
    return not lower or "accommodation" in lower

_mem_lock = threading.Lock()
_photo_mem_cache: OrderedDict[str, str] = OrderedDict()
_geo_mem_cache: OrderedDict[str, dict[str, Any]] = OrderedDict()
_MAX_MEM_CACHE = 400
_MAX_UNCACHED_NOMINATIM_PER_TRIP = 6
_MAX_UNCACHED_WIKI_SPOTS_PER_TRIP = 6


def _norm(value: str) -> str:
    return " ".join(value.strip().lower().split())


def _fold_for_match(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return _norm(stripped)


def _is_valid_photo_url(url: str | None) -> bool:
    if not url or not url.startswith(("https://", "http://")):
        return False
    lower = url.lower()
    if any(token in lower for token in EXCLUDED_IMAGE_TOKENS):
        return False
    filename = unquote(urlparse(url).path.rsplit("/", 1)[-1]).lower()
    words = [w for w in re.split(r"[^a-z0-9]+", filename) if w]
    return not any(word in _BANNED_FILENAME_WORDS for word in words)


def _is_clean_photo_thumbnail(thumb: Any) -> bool:
    if not isinstance(thumb, dict):
        return False
    url = str(thumb.get("source") or "")
    if not _is_valid_photo_url(url):
        return False
    width = int(thumb.get("width") or 0)
    height = int(thumb.get("height") or 0)
    if width < _MIN_THUMB_WIDTH or height < _MIN_THUMB_HEIGHT:
        return False
    if (width / max(height, 1)) < _MIN_THUMB_ASPECT_RATIO:
        return False
    return True


def _title_matches_query(page_title: str, spot_name: str, city: str) -> bool:
    title_f = _fold_for_match(page_title)
    spot_f = _fold_for_match(spot_name)
    city_f = _fold_for_match(city)
    if not title_f or not spot_f:
        return False

    spot_tokens = [w for w in re.findall(r"[a-z0-9]{3,}", spot_f) if w not in _TITLE_STOP_WORDS]
    if spot_tokens:
        matched_tokens = sum(1 for tok in spot_tokens if tok in title_f)
        return matched_tokens >= 1 and (
            matched_tokens >= 2 or (bool(city_f) and city_f in title_f) or len(spot_tokens) == 1
        )

    unicode_tokens = [
        w for w in re.findall(r"\w{2,}", spot_name.lower()) if w not in _TITLE_STOP_WORDS
    ]
    if not unicode_tokens:
        return False
    title_l = page_title.lower()
    matched_unicode = sum(1 for tok in unicode_tokens if tok in title_l)
    return matched_unicode >= 1 and (
        matched_unicode >= 2 or (bool(city) and city.lower() in title_l) or len(unicode_tokens) == 1
    )


def _page_matches_spot(
    page: dict[str, Any],
    spot_name: str,
    city: str,
    city_lat: float | None,
    city_lon: float | None,
    *,
    allow_city_page: bool = False,
) -> str | None:
    thumb = page.get("thumbnail")
    if not _is_clean_photo_thumbnail(thumb):
        return None

    title = str(page.get("title") or "")
    if (
        not allow_city_page
        and city
        and _fold_for_match(title) == _fold_for_match(city)
        and _fold_for_match(spot_name) != _fold_for_match(city)
    ):
        return None

    coords = page.get("coordinates")
    if isinstance(coords, list) and coords and city_lat is not None and city_lon is not None:
        p_lat = coords[0].get("lat")
        p_lon = coords[0].get("lon")
        if p_lat is not None and p_lon is not None:
            dist = haversine_km(float(p_lat), float(p_lon), float(city_lat), float(city_lon))
            if dist > _MAX_CITY_DISTANCE_KM:
                return None
            return str(thumb["source"])

    if allow_city_page and _fold_for_match(title) == _fold_for_match(city):
        return str(thumb["source"])
    if _title_matches_query(title, spot_name, city):
        return str(thumb["source"])
    return None


def _mem_get(store: OrderedDict, key: str):
    with _mem_lock:
        if key in store:
            store.move_to_end(key)
            return store[key]
    return None


def _mem_set(store: OrderedDict, key: str, value: Any) -> None:
    with _mem_lock:
        store[key] = value
        store.move_to_end(key)
        while len(store) > _MAX_MEM_CACHE:
            store.popitem(last=False)


def _fetch_wiki_title_pages(client: httpx.Client, title: str, width: int) -> list[dict[str, Any]]:
    resp = client.get(
        WIKIPEDIA_API_URL,
        params={
            "action": "query",
            "prop": "pageimages|coordinates",
            "piprop": "thumbnail",
            "pithumbsize": width,
            "pilicense": "any",
            "redirects": 1,
            "format": "json",
            "formatversion": 2,
            "titles": title,
        },
    )
    resp.raise_for_status()
    pages = resp.json().get("query", {}).get("pages", [])
    return [p for p in pages if isinstance(p, dict)]


def _search_wiki_pages(client: httpx.Client, query: str, width: int, limit: int = 5) -> list[dict[str, Any]]:
    resp = client.get(
        WIKIPEDIA_API_URL,
        params={
            "action": "query",
            "generator": "search",
            "gsrsearch": query,
            "gsrlimit": limit,
            "prop": "pageimages|coordinates",
            "piprop": "thumbnail",
            "pithumbsize": width,
            "pilicense": "any",
            "format": "json",
            "formatversion": 2,
        },
    )
    resp.raise_for_status()
    pages = [p for p in resp.json().get("query", {}).get("pages", []) if isinstance(p, dict)]
    pages.sort(key=lambda p: int(p.get("index", 999)))
    return pages


def _select_verified_wiki_photo(
    client: httpx.Client,
    *,
    exact_title: str,
    search_query: str,
    spot_name: str,
    city: str,
    width: int,
    city_lat: float | None,
    city_lon: float | None,
    allow_city_page: bool,
) -> str | None:
    for page in _fetch_wiki_title_pages(client, exact_title, width):
        url = _page_matches_spot(
            page,
            spot_name,
            city,
            city_lat,
            city_lon,
            allow_city_page=allow_city_page,
        )
        if url:
            return url

    for page in _search_wiki_pages(client, search_query, width):
        url = _page_matches_spot(
            page,
            spot_name,
            city,
            city_lat,
            city_lon,
            allow_city_page=allow_city_page,
        )
        if url:
            return url
    return None


def _lookup_cached_wiki_photo(
    cache_key: str,
    client: httpx.Client | None,
    resolver,
) -> tuple[str | None, bool]:
    mem_val = _mem_get(_photo_mem_cache, cache_key)
    if mem_val is not None:
        return (mem_val or None), True

    cached = get_cached_json(cache_key)
    if isinstance(cached, dict) and "url" in cached:
        url = cached["url"]
        _mem_set(_photo_mem_cache, cache_key, url or "")
        return (url or None), True

    try:
        if client is not None:
            url = resolver(client)
        else:
            headers = {"User-Agent": USER_AGENT, "Accept-Language": "en"}
            with httpx.Client(timeout=6.0, headers=headers) as local_client:
                url = resolver(local_client)
    except Exception as exc:
        logger.debug("Wikipedia photo lookup failed for cache key '%s': %s", cache_key, exc)
        return None, False

    _mem_set(_photo_mem_cache, cache_key, url or "")
    set_cached_json(cache_key, {"url": url}, expire_seconds=REDIS_MAP_TTL_SECONDS)
    return url, False


def fetch_wikipedia_image_url(
    query: str,
    width: int = 1000,
    client: httpx.Client | None = None,
) -> tuple[str | None, bool]:
    """
    Fetch a verified Wikimedia/Wikipedia photo URL for a city or landmark query.
    Returns (url_or_none, was_cache_hit).
    """
    clean = query.strip()
    if not clean or _is_placeholder_spot(clean):
        return None, True

    cache_key = f"media:wiki:v2:query:{_norm(clean)}:{width}"
    return _lookup_cached_wiki_photo(
        cache_key,
        client,
        lambda active_client: _select_verified_wiki_photo(
            active_client,
            exact_title=clean,
            search_query=clean,
            spot_name=clean,
            city=clean,
            width=width,
            city_lat=None,
            city_lon=None,
            allow_city_page=True,
        ),
    )


def fetch_verified_spot_photo(
    spot_name: str,
    city: str,
    width: int = 800,
    client: httpx.Client | None = None,
    city_geo: dict[str, Any] | None = None,
) -> tuple[str | None, bool]:
    """
    Fetch a GPS- and title-verified landmark photo from Wikipedia PageImages.
    Returns (None, True) for placeholders and (None, False) when no clean nearby match exists.
    """
    clean_spot = spot_name.strip()
    clean_city = city.strip()
    if _is_placeholder_spot(clean_spot) or not clean_city:
        return None, True

    cache_key = f"media:wiki:v2:spot:{_norm(clean_city)}:{_norm(clean_spot)}:{width}"
    mem_val = _mem_get(_photo_mem_cache, cache_key)
    if mem_val is not None:
        return (mem_val or None), True

    cached = get_cached_json(cache_key)
    if isinstance(cached, dict) and "url" in cached:
        url = cached["url"]
        _mem_set(_photo_mem_cache, cache_key, url or "")
        return (url or None), True

    resolved_geo = city_geo if city_geo is not None else geocode_city_global(clean_city)
    city_lat = resolved_geo.get("latitude") if isinstance(resolved_geo, dict) else None
    city_lon = resolved_geo.get("longitude") if isinstance(resolved_geo, dict) else None

    return _lookup_cached_wiki_photo(
        cache_key,
        client,
        lambda active_client: _select_verified_wiki_photo(
            active_client,
            exact_title=clean_spot,
            search_query=f"{clean_spot} {clean_city}",
            spot_name=clean_spot,
            city=clean_city,
            width=width,
            city_lat=float(city_lat) if city_lat is not None else None,
            city_lon=float(city_lon) if city_lon is not None else None,
            allow_city_page=False,
        ),
    )


def _nominatim_geocode_place(
    place_name: str,
    city: str,
    client: httpx.Client,
    max_radius_km: float = 45.0,
    city_geo: dict[str, Any] | None = None,
) -> tuple[dict[str, Any] | None, bool]:
    """Free OpenStreetMap Nominatim lookup for a spot or hotel, returning (result, was_cache_hit)."""
    clean_name = place_name.strip()
    clean_city = extract_primary_city(city)
    if not clean_name:
        return None, True

    cache_key = f"map:osm_pin:v2:{_norm(clean_name)}:{_norm(clean_city)}:{int(max_radius_km)}"
    mem_val = _mem_get(_geo_mem_cache, cache_key)
    if mem_val is not None:
        return (mem_val if mem_val.get("latitude") is not None else None), True

    cached = get_cached_json(cache_key)
    if isinstance(cached, dict):
        _mem_set(_geo_mem_cache, cache_key, cached)
        return (cached if cached.get("latitude") is not None else None), True

    query = qualify_place_query(clean_name, clean_city, separator=", ")
    resolved_city_geo = (
        city_geo if city_geo is not None else (geocode_city_global(clean_city) if clean_city else None)
    )
    viewbox = build_city_viewbox(clean_city, radius_km=35.0, city_geo=resolved_city_geo)
    params: dict[str, Any] = {
        "q": query,
        "format": "jsonv2",
        "limit": 5,
        "addressdetails": 0,
    }
    if viewbox:
        params["viewbox"] = viewbox
        params["bounded"] = 1
    if resolved_city_geo and resolved_city_geo.get("country_code"):
        params["countrycodes"] = resolved_city_geo["country_code"]

    payload: dict[str, Any] = {}
    try:
        resp = client.get(NOMINATIM_SEARCH_URL, params=params)
        resp.raise_for_status()
        items = resp.json()
        for item in items if isinstance(items, list) else []:
            try:
                lat = float(item["lat"]) if item.get("lat") is not None else None
                lon = float(item["lon"]) if item.get("lon") is not None else None
            except (TypeError, ValueError):
                continue
            if not is_within_city_radius(
                lat,
                lon,
                clean_city,
                max_km=max_radius_km,
                city_geo=resolved_city_geo,
            ):
                continue
            payload = {
                "latitude": lat,
                "longitude": lon,
                "address": item.get("display_name"),
                "poi_id": str(item.get("osm_id")) if item.get("osm_id") is not None else None,
            }
            break
    except Exception as exc:
        logger.debug("Nominatim pin lookup failed for '%s': %s", query, exc)
        return None, False

    _mem_set(_geo_mem_cache, cache_key, payload)
    set_cached_json(cache_key, payload, expire_seconds=REDIS_MAP_TTL_SECONDS)
    return (payload if payload.get("latitude") is not None else None), False


def enrich_itinerary_with_free_media_and_pins(itinerary: Itinerary) -> Itinerary:
    """
    Fill missing hero_image_url, landmark spot.image_url (via Wikipedia PageImages),
    and missing SpotItem/HotelItem coordinates (via OpenStreetMap Nominatim).
    Never overwrites existing Google Maps data; deduplicates hotels and caps uncached requests.
    """
    primary_city = (
        (itinerary.destinations[0] if itinerary.destinations else itinerary.destination.split("→")[0])
        .strip()
    )

    uncached_nominatim = 0
    uncached_wiki_spots = 0
    hotel_geo_session_cache: dict[tuple[str, str], dict[str, Any] | None] = {}
    city_geo_session_cache: dict[str, dict[str, Any] | None] = {}

    def get_city_geo(city_name: str) -> dict[str, Any] | None:
        norm_city = _norm(city_name)
        if not norm_city:
            return None
        if norm_city not in city_geo_session_cache:
            city_geo_session_cache[norm_city] = geocode_city_global(city_name)
        return city_geo_session_cache[norm_city]

    headers = {"User-Agent": USER_AGENT, "Accept-Language": "en"}
    with httpx.Client(timeout=4.5, headers=headers) as client:
        # 1. Wide City Hero Photo Banner
        if not itinerary.hero_image_url and primary_city:
            hero_url, _ = fetch_wikipedia_image_url(primary_city, width=1280, client=client)
            if hero_url:
                itinerary.hero_image_url = hero_url

        # 2. Spot photos & free Nominatim pins (spots + deduplicated hotels)
        for day in itinerary.days:
            day_city = extract_primary_city(day.city or primary_city)
            day_city_geo = get_city_geo(day_city) if day_city else None

            for spot in day.spots:
                if getattr(spot, "kind", "sightseeing") != "sightseeing" or _is_placeholder_spot(spot.name):
                    continue

                if not spot.image_url and uncached_wiki_spots < _MAX_UNCACHED_WIKI_SPOTS_PER_TRIP:
                    spot_url, hit = fetch_verified_spot_photo(
                        spot.name,
                        day_city,
                        width=800,
                        client=client,
                        city_geo=day_city_geo,
                    )
                    if not hit:
                        uncached_wiki_spots += 1
                    if spot_url:
                        spot.image_url = spot_url

                if (
                    (spot.latitude is None or spot.longitude is None)
                    and uncached_nominatim < _MAX_UNCACHED_NOMINATIM_PER_TRIP
                ):
                    geo, hit = _nominatim_geocode_place(spot.name, day_city, client)
                    if not hit:
                        uncached_nominatim += 1
                    if geo and is_within_city_radius(
                        geo.get("latitude"),
                        geo.get("longitude"),
                        day_city,
                        max_km=45.0,
                        city_geo=day_city_geo,
                    ):
                        spot.latitude = geo["latitude"]
                        spot.longitude = geo["longitude"]
                        spot.address = spot.address or geo.get("address")
                        spot.poi_id = spot.poi_id or geo.get("poi_id")

            if (
                day.hotel is not None
                and not _is_placeholder_hotel(day.hotel.name)
                and (day.hotel.latitude is None or day.hotel.longitude is None)
            ):
                hotel_key = (_norm(day.hotel.name), _norm(day_city))
                if hotel_key in hotel_geo_session_cache:
                    geo = hotel_geo_session_cache[hotel_key]
                elif uncached_nominatim < _MAX_UNCACHED_NOMINATIM_PER_TRIP:
                    geo, hit = _nominatim_geocode_place(day.hotel.name, day_city, client)
                    if not hit:
                        uncached_nominatim += 1
                    if geo and not is_within_city_radius(
                        geo.get("latitude"),
                        geo.get("longitude"),
                        day_city,
                        max_km=25.0,
                        city_geo=day_city_geo,
                    ):
                        geo = None
                    hotel_geo_session_cache[hotel_key] = geo
                else:
                    geo = None

                if geo:
                    day.hotel.latitude = geo["latitude"]
                    day.hotel.longitude = geo["longitude"]
                    day.hotel.address = day.hotel.address or geo.get("address")

    return itinerary