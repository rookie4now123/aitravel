from __future__ import annotations

import json

from langchain_core.tools import tool

from app.services.intercity_service import estimate_intercity_route


@tool
def plan_intercity_route(
    from_city: str,
    to_city: str,
    preferred_mode: str = "auto",
    departure_date: str | None = None,
) -> str:
    """
    Calculate real distance, feasibility, duration, realistic USD fare, and (when available)
    real scheduled flight/transit options with carrier, service_number, and local departure/arrival times.
    - `preferred_mode`: 'auto' (defaults to flight for long-haul/overseas, train for shorter rail corridors),
      'flight', 'train', 'car', or 'vessel' (ferry/cruise).
    - `departure_date`: ISO date 'YYYY-MM-DD' for this leg (pass start_date for outbound, transfer date
      for city-to-city, end_date for return so live schedules and booking links use the right date).
    ALWAYS call this for every inter-city leg (origin -> stop1, stop1 -> stop2, ..., last_stop -> origin).
    """
    try:
        result = estimate_intercity_route(
            from_city=from_city,
            to_city=to_city,
            preferred_mode=preferred_mode,
            departure_date=departure_date,
        )
        return json.dumps(result, ensure_ascii=False)
    except Exception as exc:
        return json.dumps(
            {
                "from_city": from_city,
                "to_city": to_city,
                "departure_date": departure_date,
                "error": f"Inter-city route estimation failed: {exc}",
            },
            ensure_ascii=False,
        )