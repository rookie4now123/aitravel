from __future__ import annotations

from functools import lru_cache
import json
from pathlib import Path
from typing import Any

from app.core.config import BACKEND_DIR
from app.schemas.trip import Itinerary

DEMOS_DIR = BACKEND_DIR / "data" / "demos"


@lru_cache(maxsize=1)
def _load_demo_entries() -> dict[str, tuple[dict[str, Any], Itinerary]]:
    if not DEMOS_DIR.is_dir():
        return {}

    loaded: list[tuple[int, str, dict[str, Any], Itinerary]] = []
    for fixture_path in sorted(DEMOS_DIR.glob("*.json")):
        payload = json.loads(fixture_path.read_text(encoding="utf-8"))
        order = int(payload.get("order", 999))
        meta = dict(payload["meta"])
        itinerary = Itinerary.model_validate(payload["itinerary"])
        demo_id = str(meta.get("demo_id") or itinerary.trip_id)
        loaded.append((order, demo_id, meta, itinerary))

    loaded.sort(key=lambda item: (item[0], item[1]))
    return {demo_id: (meta, itinerary) for _, demo_id, meta, itinerary in loaded}


def list_demo_trips() -> list[dict[str, Any]]:
    """Return lightweight summary cards for the zero-token Instant Demo trips."""
    return [dict(meta) for meta, _ in _load_demo_entries().values()]


def get_demo_itinerary(demo_id: str) -> Itinerary | None:
    """Return a deep copy of a pre-cached Instant Demo Itinerary (0 tokens)."""
    entry = _load_demo_entries().get(demo_id.strip())
    if entry is None:
        return None
    return entry[1].model_copy(deep=True)
