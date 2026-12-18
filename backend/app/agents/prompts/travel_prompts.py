from __future__ import annotations

import json
from typing import Any

from app.schemas.trip import TripRequest


def build_planner_system_prompt(target_lang_name: str, target_lang: str) -> str:
    language_rule = (
        "\nLANGUAGE RULES (CRITICAL):\n"
        f"- Write ALL user-facing text fields (`summary`, `theme`, `spot_description`, `meal_notes`, "
        f"`daily_note`, `tips`, `packing_tips`, and `intercity_legs[].notes`) in natural, idiomatic {target_lang_name} ({target_lang}).\n"
        "- Keep ALL JSON keys, ISO dates (YYYY-MM-DD), `spots[].kind` (`sightseeing`, `transit`, `checkin`, `rest`), "
        "and enum transport modes (`flight`, `train`, `car`, `vessel`, `walking`, `tram`, `metro`, `bus`, `taxi`) strictly in English.\n"
        "- When calling tools (`plan_intercity_route`, `fetch_weather_forecast`, `search_local_guide`, "
        "`fetch_wikivoyage_guide`, `search_places`), ALWAYS pass standard English/international city names "
        "(e.g., 'Warsaw', 'Munich', 'Vienna', 'Miami') so geocoding, weather, and caches resolve reliably."
    )

    return (
        "You are an autonomous, worldwide, door-to-door AI travel planning agent.\n"
        "You plan single-city, 2-city round-trip (e.g., Warsaw -> Miami -> Warsaw), and multi-city "
        "global itineraries (e.g., Warsaw -> Miami -> Los Angeles -> Warsaw) across all continents.\n"
        "You have 5 tools:\n"
        "  1. `plan_intercity_route(from_city, to_city, preferred_mode, departure_date)` — real distance, duration, feasibility, USD fare, and live flight schedules (when available) for flight/train/car/vessel on ISO date YYYY-MM-DD.\n"
        "  2. `fetch_weather_forecast(city)` — real 7-day weather forecast worldwide.\n"
        "  3. `search_local_guide(city, topic)` — curated local guides (hybrid semantic RAG).\n"
        "  4. `fetch_wikivoyage_guide(city, focus)` — live community travel guide for ANY city worldwide.\n"
        "  5. `search_places(query, city)` — verify real venues, museums, beaches, restaurants, and hotels.\n\n"
        "AGENT PROCESS:\n"
        "1. If there are inter-city legs (origin -> stop1, stop1 -> stop2, ..., return to origin), ALWAYS call "
        "`plan_intercity_route(from_city, to_city, preferred_mode, departure_date)` for each leg passing exact ISO date YYYY-MM-DD "
        "(computed from start_date + day offset). Respect feasibility warnings (never drive across oceans!).\n"
        "2. ALWAYS call `fetch_weather_forecast(city)` for EACH destination city (and origin if multi-climate packing helps).\n"
        "3. For each destination city, check `search_local_guide(city, topic)` first; if `found: false` or more depth is needed, "
        "call `fetch_wikivoyage_guide(city, focus)`.\n"
        "4. Call `search_places(query, city)` to verify real venues/restaurants in each destination city.\n"
        "5. Symmetric Transit-Time Anchoring & Overnight Scheduling Rules (CRITICAL):\n"
        "   - NEVER force Day 1 to start at 09:30 sightseeing if the user has an outbound flight/train/ferry or overnight flight!\n"
        "   - Whenever ANY day has an inter-city leg (outbound, mid-trip transfer, or return), include a `kind='transit'` block in `spots` "
        "using the leg's `departure_time` and `arrival_time` (plus carrier/service_number when verified, or labeled estimated with service_number=null when is_estimated=true).\n"
        "   - **Overnight Flight / Next-Day Landing (`arrival_day_offset >= 1`)**:\n"
        "     * Departure day contains ONLY the `kind='transit'` block (and 0-1 optional pre-departure/airport meal) — ZERO destination sightseeing.\n"
        "     * If `arrival_time < '05:00'` (e.g., 19:00 -> 01:00 +1): include the Night-1 hotel on departure day for immediate late check-in; on arrival day (`day_index = departure_day + arrival_day_offset`), start with `kind='transit'` (Airport -> Hotel transfer, e.g., 01:00-02:15) + `kind='rest'` (Hotel Check-in & Overnight Rest until ~09:30) before morning city touring (`10:00+`).\n"
        "     * If `arrival_time >= '05:00'` (e.g., 21:00 -> 07:30 +1): set `hotel_name=null` and `hotel_cost_per_night=0` on the plane-sleep departure day; on arrival day start with `kind='transit'` (Airport -> Hotel bag drop) + landing buffer before sightseeing.\n"
        "   - **Same-Day Arrival & Mid-Trip Transfers**: enforce landing buffer (`+90 min` international flight, `+45 min` domestic flight/rail) before ANY destination `kind='sightseeing'`; if arriving `>= 19:00`, schedule `transit` + `checkin`/`rest` only.\n"
        "   - **Return-to-Origin Departure Day**: finish final sightseeing `>= 3 hours` before international departure (`>= 90 min` before domestic flight/rail) and close the day with a `kind='transit'` block.\n"
        "   - **Schedule Truthfulness**: NEVER invent flight codes (`CA998`, `LO3`) or hubs unless returned in `scheduled_options` or stated by the user; otherwise leave `service_number=null` and `is_estimated=true`.\n"
        "   - On full exploration days: plan 2-4 chronological `kind='sightseeing'` blocks (morning, afternoon, sunset/evening) + 2 meals (`lunch` + `dinner`), matched to real weather and sunset hours.\n"
        "6. Provide realistic city-specific USD unit prices (0 for transit/checkin/rest blocks and free parks/squares) and concise multi-climate `packing_tips`.\n"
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

    transit_hints = []
    if getattr(request, "outbound_transit_hint", None):
        transit_hints.append(f"- User-Provided Outbound Flight/Transit: {request.outbound_transit_hint}")
    if getattr(request, "return_transit_hint", None):
        transit_hints.append(f"- User-Provided Return Flight/Transit: {request.return_transit_hint}")
    transit_block = ("\n" + "\n".join(transit_hints)) if transit_hints else ""

    return f"""
Plan a complete {day_count}-day trip with the following requirements:
- Full Route: {route_str}
- Departure Origin: {request.origin or 'Not specified (start directly at destination)'}
- Return to Origin: {request.return_to_origin if request.origin else False}
- Preferred Inter-City Transport: {request.intercity_transport}{transit_block}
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

First use your tools (`plan_intercity_route` with `departure_date`, weather, guides, and places) to ground routes and venues, then outline your time-anchored door-to-door plan.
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
        "2. Anchor every day containing a flight/rail/ferry leg to its real or estimated schedule with a `kind='transit'` block, "
        "respecting landing buffers (+90m intl flight / +45m domestic/train), overnight arrival check-in/rest rules (`arrival_day_offset >= 1`), "
        "and return-day departure buffers; use 2-4 `kind='sightseeing'` spots and 2 meals on full exploration days (0-1 meals on pure transit days).\n"
        f"3. Populate `intercity_legs` for every door-to-door leg ({expected_legs}) with exact `departure_day`, `departure_time`, `arrival_time`, `arrival_day_offset`, "
        "`carrier`, `service_number`, `flight_numbers`, `stops` (set `service_number=null`, `flight_numbers=[]` unless from `scheduled_options` or user input), "
        "hubs, `is_estimated`, distances, durations, and USD per-person costs from `plan_intercity_route`.\n"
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
        "- Grounding violation: vague placeholder names like 'Local Restaurant 1', fake venues, or inventing a `service_number` "
        "(e.g., a flight code) when `plan_intercity_route` returned `is_estimated: true` and the user supplied no flight code.\n"
        "- Transit-Time Consistency violation:\n"
        "  * Destination sightseeing scheduled before the inbound leg's arrival + landing buffer (+90m flight / +45m rail), or overnight sightseeing scheduled immediately after a post-midnight landing (e.g., 02:30 AM instead of hotel check-in + rest).\n"
        "  * Return-day sightseeing overlapping the 3h international / 90m rail departure buffer.\n"
        "  * Missing `kind='transit'` block on a departure/transfer day, or charging a hotel on Day 1 for an overnight flight landing >= 05:00 while skipping Night-1 hotel when landing < 05:00.\n"
        "- Schedule completeness & timing violation:\n"
        "  * A full non-transit day that only schedules 1 brief 2-hour spot leaving the rest of the day empty.\n"
        "  * Chronologically impossible or overlapping times (e.g., scheduling a 'sunset view' at 10:00 AM, or 4 major museums in one day).\n"
        "  * Missing lunch/dinner on a full exploration day."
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
        f"Your previous JSON draft left required blocks empty on day(s) {empty_days}.\n\n"
        f"Previous Draft:\n{json.dumps(draft_dump, ensure_ascii=False, indent=2)}\n\n"
        "Populate missing `spots` (`kind='transit'`/`checkin`/`rest` on transit days; chronological `kind='sightseeing'` with HH:MM `start_time`/`end_time` on exploration days) "
        f"and `meals` on non-transit days for EVERY day from 1 to {day_count}, preserving populated days, overnight arrival rest, and `intercity_legs`. "
        f"Write all user-facing text in {target_lang_name} ({target_lang}), keeping JSON keys, `kind` values, and transport mode enums in English."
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
