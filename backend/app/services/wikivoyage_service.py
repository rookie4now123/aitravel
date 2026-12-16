from __future__ import annotations

from contextlib import closing
import json
import logging
import re
import sqlite3
import time
from typing import Any
import unicodedata

import httpx

from app.core.config import RAG_SQLITE_DB_PATH, REDIS_RAG_TTL_SECONDS
from app.services.cache_service import get_cached_json, set_cached_json


logger = logging.getLogger(__name__)

WIKIVOYAGE_API_URL = "https://en.wikivoyage.org/w/api.php"
WIKIVOYAGE_USER_AGENT = "TripPlannerAgent/1.0 (https://localhost; travel-planner-backend)"
WIKIVOYAGE_TIMEOUT_SECONDS = 15.0
WIKIVOYAGE_SQLITE_TTL_SECONDS = 7 * 24 * 3600  # 7 days

PRIORITY_SECTIONS = (
    "Overview",
    "Understand",
    "Get around",
    "See",
    "Do",
    "Eat",
    "Drink",
    "Sleep",
)


def _fold_city_key(city: str) -> str:
    replaced = city.replace("ł", "l").replace("Ł", "L")
    return (
        unicodedata.normalize("NFKD", replaced)
        .encode("ascii", "ignore")
        .decode("ascii")
        .lower()
        .strip()
    )


def _connect_cache_db() -> sqlite3.Connection:
    RAG_SQLITE_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(RAG_SQLITE_DB_PATH, timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA busy_timeout=30000;")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS wikivoyage_cache (
            city_key TEXT PRIMARY KEY,
            page_title TEXT NOT NULL,
            page_url TEXT NOT NULL,
            sections_json TEXT NOT NULL,
            fetched_at REAL NOT NULL
        )
        """
    )
    conn.commit()
    return conn


def _read_sqlite_cache(city_key: str) -> dict[str, Any] | None:
    try:
        with closing(_connect_cache_db()) as conn:
            row = conn.execute(
                """
                SELECT page_title, page_url, sections_json, fetched_at
                FROM wikivoyage_cache
                WHERE city_key = ?
                """,
                (city_key,),
            ).fetchone()
            if row is None:
                return None
            if time.time() - float(row["fetched_at"]) > WIKIVOYAGE_SQLITE_TTL_SECONDS:
                return None
            return {
                "page_title": str(row["page_title"]),
                "page_url": str(row["page_url"]),
                "sections": json.loads(str(row["sections_json"])),
            }
    except sqlite3.Error as exc:
        logger.debug("Wikivoyage SQLite cache read failed: %s", exc)
        return None


def _write_sqlite_cache(city_key: str, payload: dict[str, Any]) -> None:
    try:
        with closing(_connect_cache_db()) as conn:
            with conn:
                conn.execute(
                    """
                    INSERT INTO wikivoyage_cache (city_key, page_title, page_url, sections_json, fetched_at)
                    VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(city_key) DO UPDATE SET
                        page_title = excluded.page_title,
                        page_url = excluded.page_url,
                        sections_json = excluded.sections_json,
                        fetched_at = excluded.fetched_at
                    """,
                    (
                        city_key,
                        payload["page_title"],
                        payload["page_url"],
                        json.dumps(payload["sections"], ensure_ascii=False),
                        time.time(),
                    ),
                )
    except sqlite3.Error as exc:
        logger.debug("Wikivoyage SQLite cache write failed: %s", exc)


def _parse_wikivoyage_sections(extract_text: str) -> dict[str, str]:
    """Parse MediaWiki plain-text extract (`== Heading ==`) into clean sections."""
    sections: dict[str, list[str]] = {"Overview": []}
    current_section = "Overview"

    for raw_line in extract_text.splitlines():
        line = raw_line.strip()
        if not line:
            continue

        # Match top-level H2 headings: == See ==
        h2_match = re.match(r"^==\s*([^=]+?)\s*==$", line)
        if h2_match:
            current_section = h2_match.group(1).strip()
            sections.setdefault(current_section, [])
            continue

        # Keep H3 subheadings inline as readable labels (e.g., === Museums === -> [Museums])
        h3_match = re.match(r"^===\s*([^=]+?)\s*===$", line)
        if h3_match:
            sub = h3_match.group(1).strip()
            sections.setdefault(current_section, []).append(f"[{sub}]")
            continue

        sections.setdefault(current_section, []).append(line)

    cleaned: dict[str, str] = {}
    for name, lines in sections.items():
        body = "\n".join(lines).strip()
        if body:
            cleaned[name] = body
    return cleaned


def _fetch_page_extract(client: httpx.Client, title: str) -> tuple[str, str] | None:
    """Fetch (canonical_title, plain_text_extract) from Wikivoyage, resolving redirects."""
    resp = client.get(
        WIKIVOYAGE_API_URL,
        params={
            "action": "query",
            "prop": "extracts",
            "explaintext": 1,
            "redirects": 1,
            "format": "json",
            "formatversion": 2,
            "titles": title,
        },
    )
    resp.raise_for_status()
    data = resp.json()
    pages = data.get("query", {}).get("pages", [])
    if not pages:
        return None

    page = pages[0]
    if page.get("missing") or not page.get("extract"):
        return None

    return str(page.get("title", title)), str(page["extract"])


def _search_wikivoyage_title(client: httpx.Client, city: str) -> str | None:
    """Search Wikivoyage for the best matching article title when direct lookup misses."""
    resp = client.get(
        WIKIVOYAGE_API_URL,
        params={
            "action": "query",
            "list": "search",
            "srsearch": city,
            "srlimit": 1,
            "format": "json",
            "formatversion": 2,
        },
    )
    resp.raise_for_status()
    results = resp.json().get("query", {}).get("search", [])
    if not results:
        return None
    return str(results[0].get("title", "")).strip() or None


def _select_sections_for_agent(
    all_sections: dict[str, str],
    focus: str = "",
    max_chars_per_section: int = 1100,
    max_total_chars: int = 6500,
) -> dict[str, str]:
    """Select and trim the most relevant Wikivoyage sections to keep LLM context focused."""
    selected: dict[str, str] = {}
    focus_lower = focus.strip().lower()

    # Map common user/agent focus words to Wikivoyage standard section names
    preferred_order = list(PRIORITY_SECTIONS)
    if any(w in focus_lower for w in ("food", "eat", "restaurant", "cuisine", "dining")):
        preferred_order = ["Eat", "Drink", "See", "Overview", "Get around", "Sleep", "Do"]
    elif any(w in focus_lower for w in ("hotel", "stay", "sleep", "accommodation")):
        preferred_order = ["Sleep", "Understand", "Get around", "See", "Eat", "Do"]
    elif any(w in focus_lower for w in ("museum", "art", "indoor", "rain", "snow", "culture")):
        preferred_order = ["See", "Do", "Eat", "Get around", "Overview", "Sleep"]

    # Case-insensitive lookup over available sections
    lower_to_actual = {k.lower(): k for k in all_sections}
    total_chars = 0

    for sec_name in preferred_order:
        actual_key = lower_to_actual.get(sec_name.lower())
        if not actual_key:
            continue
        text = all_sections[actual_key]
        clipped = text[:max_chars_per_section].rsplit("\n", 1)[0] if len(text) > max_chars_per_section else text
        if total_chars + len(clipped) > max_total_chars:
            remaining = max_total_chars - total_chars
            if remaining < 200:
                break
            clipped = clipped[:remaining]
        selected[actual_key] = clipped
        total_chars += len(clipped)

    return selected


def fetch_full_wikivoyage_guide(city: str) -> dict[str, Any] | None:
    """
    Fetch full parsed Wikivoyage guide for `city` using Redis (L1), SQLite (L2),
    and the live MediaWiki API. Returns None if no article matches.
    """
    city_key = _fold_city_key(city)
    if not city_key:
        raise ValueError("city must not be empty.")

    redis_cache_key = f"wikivoyage:guide:{city_key}"
    full_guide = get_cached_json(redis_cache_key)
    cache_source = "redis"

    if full_guide is None:
        full_guide = _read_sqlite_cache(city_key)
        cache_source = "sqlite"

    if full_guide is None:
        cache_source = "live_api"
        headers = {"User-Agent": WIKIVOYAGE_USER_AGENT}
        with httpx.Client(timeout=WIKIVOYAGE_TIMEOUT_SECONDS, headers=headers) as client:
            fetched = _fetch_page_extract(client, city.strip())
            if fetched is None:
                resolved_title = _search_wikivoyage_title(client, city.strip())
                if resolved_title:
                    fetched = _fetch_page_extract(client, resolved_title)

        if fetched is None:
            return None

        canonical_title, extract_text = fetched
        sections = _parse_wikivoyage_sections(extract_text)
        page_url = f"https://en.wikivoyage.org/wiki/{canonical_title.replace(' ', '_')}"

        full_guide = {
            "page_title": canonical_title,
            "page_url": page_url,
            "sections": sections,
        }
        _write_sqlite_cache(city_key, full_guide)
        set_cached_json(redis_cache_key, full_guide, expire_seconds=REDIS_RAG_TTL_SECONDS)
    elif cache_source == "sqlite":
        set_cached_json(redis_cache_key, full_guide, expire_seconds=REDIS_RAG_TTL_SECONDS)

    return {
        "page_title": full_guide["page_title"],
        "page_url": full_guide["page_url"],
        "sections": full_guide.get("sections", {}),
        "cache": cache_source,
    }


def get_wikivoyage_guide(city: str, focus: str = "") -> dict[str, Any]:
    """
    Fetch a structured travel guide for `city` from Wikivoyage,
    cached in Redis (L1) and SQLite (L2).
    """
    full_guide = fetch_full_wikivoyage_guide(city)
    if full_guide is None:
        return {
            "city": city,
            "found": False,
            "source": "wikivoyage",
            "message": f"No Wikivoyage article found for '{city}'.",
            "sections": {},
        }

    cache_source = str(full_guide["cache"])
    logger.info("wikivoyage guide loaded: city=%s source=%s", city, cache_source)

    trimmed_sections = _select_sections_for_agent(
        full_guide.get("sections", {}),
        focus=focus,
    )
    return {
        "city": full_guide["page_title"],
        "found": True,
        "source": "wikivoyage",
        "cache": cache_source,
        "page_url": full_guide["page_url"],
        "sections": trimmed_sections,
    }