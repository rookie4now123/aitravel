from __future__ import annotations

import json

from langchain_core.tools import tool

from app.services.intercity_service import estimate_intercity_route


@tool
def plan_intercity_route(
    from_city: str,
    to_city: str,
    preferred_mode: str = "auto",
) -> str:
    """
    Calculate real distance, feasibility, duration, and realistic USD fare between two cities worldwide.
    `preferred_mode` can be 'auto' (defaults to flight for long-haul/overseas, train for shorter rail corridors),
    'flight', 'train', 'car', or 'vessel' (ferry/cruise).
    ALWAYS call this for every inter-city leg (origin -> stop1, stop1 -> stop2, ..., last_stop -> origin)
    so transit times, jet lag, realistic airfare/rail/car costs, and ocean feasibility are grounded in reality.
    """
    try:
        result = estimate_intercity_route(
            from_city=from_city,
            to_city=to_city,
            preferred_mode=preferred_mode,
        )
        return json.dumps(result, ensure_ascii=False)
    except Exception as exc:
        return json.dumps(
            {
                "from_city": from_city,
                "to_city": to_city,
                "error": f"Inter-city route estimation failed: {exc}",
            },
            ensure_ascii=False,
        )