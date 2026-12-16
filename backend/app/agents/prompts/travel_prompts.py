from __future__ import annotations

import json
from typing import Any

from app.schemas.trip import TripRequest


def build_planner_system_prompt(target_lang_name: str, target_lang: str) -> str:
    language_rule = (
        "\nLANGUAGE RULES (CRITICAL):\n"
        f"- Write ALL user-facing text fields (`summary`, `theme`, `spot_description`, `meal_notes`, "
        f"`daily_note`, `tips`, `packing_tips`, and `intercity_legs[].notes`) in natural, idiomatic {target_lang_name} ({target_lang}).\n"
        "- Keep ALL JSON keys, ISO dates (YYYY-MM-DD), and enum transport modes (`flight`, `train`, `car`, `vessel`, "
        "`walking`, `tram`, `metro`, `bus`, `taxi`) strictly in English.\n"
        "- When calling tools (`plan_intercity_route`, `fetch_weather_forecast`, `search_local_guide`, "
        "`fetch_wikivoyage_guide`, `search_places`), ALWAYS pass standard English/international city names "
        "(e.g., 'Warsaw', 'Munich', 'Vienna', 'Miami') so geocoding, weather, and caches resolve reliably."
    )

    return (
        "You are an autonomous, worldwide, door-to-door AI travel planning agent.\n"
        "You plan single-city, 2-city round-trip (e.g., Warsaw -> Miami -> Warsaw), and multi-city "
        "global itineraries (e.g., Warsaw -> Miami -> Los Angeles -> Warsaw) across all continents.\n"
        "You have 5 tools:\n"
        "  1. `plan_intercity_route(from_city, to_city, preferred_mode)` — real distance, duration, feasibility, and USD fare for flight/train/car/vessel.\n"
        "  2. `fetch_weather_forecast(city)` — real 7-day weather forecast worldwide.\n"
        "  3. `search_local_guide(city, topic)` — curated local guides (hybrid semantic RAG).\n"
        "  4. `fetch_wikivoyage_guide(city, focus)` — live community travel guide for ANY city worldwide.\n"
        "  5. `search_places(query, city)` — verify real venues, museums, beaches, restaurants, and hotels.\n\n"
        "AGENT PROCESS:\n"
        "1. If there are inter-city legs (origin -> stop1, stop1 -> stop2, ..., return to origin), ALWAYS call "
        "`plan_intercity_route` for each leg using the user's preferred mode (defaulting to 'flight' for long-haul/overseas, "
        "or 'train'/'car'/'vessel' when requested and feasible). Respect feasibility warnings (never drive across oceans!).\n"
        "2. ALWAYS call `fetch_weather_forecast(city)` for EACH destination city (and origin if multi-climate packing helps).\n"
        "3. For each destination city, check `search_local_guide(city, topic)` first; if `found: false` or more depth is needed, "
        "call `fetch_wikivoyage_guide(city, focus)`.\n"
        "4. Call `search_places(query, city)` to verify real venues/restaurants in each destination city.\n"
        "5. Complete Morning-to-Night Daily Scheduling (AI-Judged Pacing):\n"
        "   - Do NOT output just 1 landmark at 10:00-12:00! Design a realistic, complete morning-to-night flow for every day.\n"
        "   - If the user specified exact days per city, follow them strictly; otherwise split total days proportionally based on city size and transit time.\n"
        "   - Dynamically judge the right number of spots per day based on context:\n"
        "     * Full exploration days: typically 2-4 chronological spots covering morning, afternoon, and sunset/evening\n"
        "       (e.g., relaxed pace or huge museum = 2-3 unhurried spots; moderate/compact pace = 3-4 well-grouped spots).\n"
        "     * Arrival, departure, or long inter-city transfer days: 1-2 lighter spots timed realistically around flight/train times.\n"
        "   - Include 2 realistic meals per full day (typically `lunch` + `dinner`, and optional `breakfast` or `cafe`),\n"
        "     or 1-2 meals on partial arrival/departure days.\n"
        "   - Assign realistic, non-overlapping, chronological `start_time` and `end_time` (24h `HH:MM`) to every spot:\n"
        "     * Never schedule a sunset viewpoint at 10:00 AM! Match real seasonal sunset times (e.g., ~16:00-17:30 in winter Europe).\n"
        "     * Respect user notes (e.g., 'don't wake up early' -> start at 10:00 or 10:30, not 08:30).\n"
        "   - Match indoor vs. outdoor attractions and local transport to each city's real weather forecast.\n"
        "6. Provide realistic city-specific USD unit prices (0 for free parks/beaches/squares) and concise multi-climate `packing_tips`.\n"
        + language_rule
    )


def build_planner_human_prompt(
    request: TripRequest,
    day_count: int,
    route_str: str,
    expected_legs: list[tuple[str, str]],
    user_memories: list[str] | None,
) -> str:
    stops_lines = [
        f"  - {s.city}: {s.days} day(s) explicitly requested"
        if s.days is not None
        else f"  - {s.city}: days not specified (allocate smartly)"
        for s in request.destinations
    ]
    legs_text = (
        "\n".join(f"  - Leg {i + 1}: {a} -> {b}" for i, (a, b) in enumerate(expected_legs))
        if expected_legs
        else "  - None (single destination without departure city)"
    )
    memory_block = "\n".join(f"- {m}" for m in user_memories) if user_memories else "None"

    return f"""
Plan a complete {day_count}-day trip with the following requirements:
- Full Route: {route_str}
- Departure Origin: {request.origin or 'Not specified (start directly at destination)'}
- Return to Origin: {request.return_to_origin if request.origin else False}
- Preferred Inter-City Transport: {request.intercity_transport}
- Destination Stops:
{chr(10).join(stops_lines)}
- Required Inter-City Legs to Check & Include:
{legs_text}
- Start Date: {request.start_date.isoformat()}
- End Date: {request.end_date.isoformat()}
- Travelers: {request.travelers}
- Total Target Budget (USD): {request.budget}
- Preferences: {', '.join(request.preferences) if request.preferences else 'No special preferences'}
- Pace: {request.pace or 'Moderate'}
- Dietary Preferences: {', '.join(request.dietary_preferences) if request.dietary_preferences else 'None'}
- Hotel Level: {request.hotel_level or 'Comfortable'}
- Additional Notes: {request.special_notes or 'None'}

Remembered User Preferences (respect dietary & style habits unless overridden above):
{memory_block}

First use your tools to check inter-city routes, weather for each destination, city travel guides, and key venues, then outline your door-to-door plan.
"""


def build_finalization_prompt(
    day_count: int,
    expected_legs: list[tuple[str, str]],
    target_lang_name: str,
    target_lang: str,
) -> str:
    return (
        f"Now finalize the complete {day_count}-day itinerary as structured `AgentPlannerDraft` output.\n"
        "Rules:\n"
        f"1. `days` must have day_index sequentially numbered from 1 to {day_count}, with `city` set on EVERY day.\n"
        "2. Each day must contain a complete morning-to-night `spots` list (chronological non-overlapping `start_time`/`end_time`, "
        "AI-judged 2-4 spots on full days and 1-2 spots on flight/transfer days) and a `meals` list (typically lunch + dinner).\n"
        f"3. Populate `intercity_legs` for every door-to-door leg ({expected_legs}) with exact `departure_day` "
        f"(e.g., Day 1 for outbound, transfer day for city-to-city, Day {day_count} for return) using the realistic distances, "
        "durations, feasible modes, and USD per-person costs from `plan_intercity_route`.\n"
        "4. Align daily attractions and local `transport_mode` with each city's weather forecast and transit/jet-lag days.\n"
        "5. Ground attractions, restaurants, dishes, and hotels in the guides and `search_places` results.\n"
        "6. Provide realistic USD unit prices (per-spot `ticket_cost_per_person`, per-meal `cost_per_person`, "
        "`hotel_cost_per_night`, `transport_cost_per_person`) and 3-5 concise `packing_tips` tailored to all cities' climates & timezones.\n"
        f"7. Write all user-facing text in {target_lang_name} ({target_lang}), keeping JSON keys and transport mode enums in English."
    )


def build_critic_prompts(
    request: TripRequest,
    route_str: str,
    expected_legs: list[tuple[str, str]],
    cost_summary: dict[str, float],
    tool_observations: dict[str, list[str]],
    draft_dump: dict[str, Any],
) -> tuple[str, str]:
    weather_context = "\n".join(tool_observations.get("weather", [])) or "No weather tool data captured."
    places_context = "\n".join(tool_observations.get("places", [])[:4]) or "No place verification data captured."
    routes_context = "\n".join(tool_observations.get("routes", [])) or "No inter-city route tool data captured."

    stops_spec = [
        f"{s.city} ({s.days} days requested)" if s.days else f"{s.city} (AI-allocated days)"
        for s in request.destinations
    ]

    critic_system = (
        "You are a strict, impartial Worldwide Travel Itinerary Verifier and Quality Critic.\n"
        "Evaluate the proposed travel draft against the user's route, inter-city feasibility, real weather forecasts, "
        "exact computed group budget (including flights/trains/cars/vessels), and retrieved place data using a 1-5 rubric:\n"
        "  1 = Poor / major violation, 2 = Bad, 3 = Mediocre / partial miss, 4 = Good, 5 = Excellent.\n"
        "Set `passed = True` ONLY if all 4 scores are >= 4 and there are no major violations:\n"
        "- Route & Transport violation: missing a requested destination, ignoring exact per-city days when specified, "
        "missing required origin/return legs, or proposing an impossible mode (e.g., driving across an ocean).\n"
        "- Weather violation: scheduling an outdoor-only beach/park/walk on a heavy rain, storm, or snow day.\n"
        "- Budget violation: computed group total exceeds target budget by more than 15% when budget > 0 "
        "(unless target budget is genuinely impossible for international airfare + nights/travelers, in which case note it clearly).\n"
        "- Notes/constraint violation: ignoring explicit special_notes, dietary_preferences, or user memories.\n"
        "- Grounding violation: vague placeholder names like 'Local Restaurant 1' or fake venues.\n"
        "- Schedule completeness & timing violation:\n"
        "  * A full non-transit day that only schedules 1 brief 2-hour spot leaving the rest of the day empty.\n"
        "  * Chronologically impossible or overlapping times (e.g., scheduling a 'sunset view' at 10:00 AM, or 4 major museums in one day).\n"
        "  * Missing lunch/dinner on a full day, or overcrowding a long-haul flight arrival day."
    )

    critic_human = f"""
USER REQUEST:
- Route: {route_str}
- Destination Stops: {', '.join(stops_spec)}
- Expected Inter-City Legs: {expected_legs}
- Preferred Inter-City Transport: {request.intercity_transport}
- Dates: {request.start_date.isoformat()} to {request.end_date.isoformat()}
- Travelers: {request.travelers}
- Target Budget (USD): {request.budget}
- Preferences: {', '.join(request.preferences) if request.preferences else 'None'}
- Pace: {request.pace or 'Moderate'}
- Dietary Preferences: {', '.join(request.dietary_preferences) if request.dietary_preferences else 'None'}
- Hotel Level: {request.hotel_level or 'Comfortable'}
- Special Notes: {request.special_notes or 'None'}

EXACT PYTHON-COMPUTED GROUP COST OF DRAFT (USD):
{json.dumps(cost_summary, indent=2)}

INTER-CITY ROUTE FEASIBILITY DATA:
{routes_context[:2500]}

WEATHER FORECASTS RETRIEVED BY TOOLS:
{weather_context[:2500]}

VERIFIED PLACES RETRIEVED BY TOOLS:
{places_context[:2500]}

PROPOSED ITINERARY DRAFT:
{json.dumps(draft_dump, ensure_ascii=False, indent=2)}

Evaluate strictly against all 4 rubric criteria and provide concrete day/leg revision_feedback if `passed` is False.
"""
    return critic_system, critic_human


def build_empty_days_repair_prompt(
    empty_days: list[int],
    draft_dump: dict[str, Any],
    day_count: int,
    target_lang_name: str,
    target_lang: str,
) -> str:
    return (
        f"Your previous JSON draft left `spots` or `meals` empty on day(s) {empty_days}.\n\n"
        f"Previous Draft:\n{json.dumps(draft_dump, ensure_ascii=False, indent=2)}\n\n"
        "Populate real, verified morning-to-night `spots` (with HH:MM `start_time`/`end_time`) "
        f"and `meals` for EVERY single day from 1 to {day_count}, preserving the existing populated days and `intercity_legs`. "
        f"Write all user-facing text in {target_lang_name} ({target_lang}), keeping JSON keys and transport mode enums in English."
    )


def build_revision_prompt(
    day_count: int,
    draft_dump: dict[str, Any],
    issues: list[str],
    revision_feedback: str,
    target_lang_name: str,
    target_lang: str,
) -> str:
    issues_lines = "\n".join(f"- {issue}" for issue in issues)
    return (
        f"A quality verifier reviewed your {day_count}-day draft and found issues to fix.\n\n"
        f"Previous Draft:\n{json.dumps(draft_dump, ensure_ascii=False, indent=2)}\n\n"
        f"Verifier Issues:\n{issues_lines}\n\n"
        f"Revision Instructions:\n{revision_feedback}\n\n"
        f"Output the revised, improved {day_count}-day AgentPlannerDraft addressing every issue above "
        f"while preserving day_index 1..{day_count}, per-day `city`, `intercity_legs`, and realistic USD unit pricing."
        f"Write all user-facing text in {target_lang_name} ({target_lang}), keeping JSON keys and transport mode enums in English."
    )
