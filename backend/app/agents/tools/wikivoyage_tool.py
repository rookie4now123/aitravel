from __future__ import annotations

import json

from langchain_core.tools import tool

from app.services.wikivoyage_service import get_wikivoyage_guide


@tool
def fetch_wikivoyage_guide(city: str, focus: str = "") -> str:
    """
    Fetch a live, community-maintained travel guide from Wikivoyage for any city worldwide.
    Returns structured sections including neighborhoods (Understand), local transit (Get around),
    landmarks & museums (See), activities (Do), local dishes & restaurants (Eat/Drink), and lodging (Sleep).
    Use this whenever `search_local_guide` returns `found: false` or when you need extra
    details on restaurants, neighborhoods, or indoor attractions.
    Optional `focus` can be e.g. 'food', 'museums', 'indoor', or 'hotels'.
    """
    try:
        guide = get_wikivoyage_guide(city=city, focus=focus)
        return json.dumps(guide, ensure_ascii=False)
    except Exception as exc:
        return json.dumps(
            {
                "city": city,
                "found": False,
                "error": f"Wikivoyage lookup failed: {exc}",
            },
            ensure_ascii=False,
        )