from __future__ import annotations

import json
from typing import Any

from app.agents.parsers import AgentIntercityLegDraft, AgentPlannerDraft
from app.schemas.trip import TripRequest


def normalize_leg_key(from_city: str, to_city: str) -> tuple[str, str]:
    """Normalize an origin/destination pair for deterministic route lookup."""
    norm_from = " ".join((from_city or "").strip().lower().split())
    norm_to = " ".join((to_city or "").strip().lower().split())
    return norm_from, norm_to


def _compact_code(value: str | None) -> str:
    return "".join((value or "").split()).upper()


def _route_priority(route_data: dict[str, Any]) -> tuple[int, int]:
    options = route_data.get("scheduled_options")
    has_options = 1 if isinstance(options, list) and len(options) > 0 else 0
    has_date = 1 if route_data.get("departure_date") else 0
    return (has_options, has_date)


def record_verified_route(
    verified_routes_by_leg: dict[tuple[str, str], dict[str, Any]],
    tool_args: dict[str, Any],
    tool_output: str,
) -> None:
    """Capture plan_intercity_route JSON payloads keyed by both tool args and geocoded city names."""
    try:
        parsed = json.loads(tool_output)
    except Exception:
        return
    if not isinstance(parsed, dict) or "error" in parsed:
        return

    candidate_pairs: set[tuple[str, str]] = set()
    parsed_from = str(parsed.get("from_city") or "").strip()
    parsed_to = str(parsed.get("to_city") or "").strip()
    if parsed_from and parsed_to:
        candidate_pairs.add(normalize_leg_key(parsed_from, parsed_to))

    arg_from = str(tool_args.get("from_city") or "").strip()
    arg_to = str(tool_args.get("to_city") or "").strip()
    if arg_from and arg_to:
        candidate_pairs.add(normalize_leg_key(arg_from, arg_to))

    new_priority = _route_priority(parsed)
    for key in candidate_pairs:
        existing = verified_routes_by_leg.get(key)
        if existing is None or new_priority >= _route_priority(existing):
            verified_routes_by_leg[key] = parsed


def _option_match_score(leg: AgentIntercityLegDraft, option: dict[str, Any]) -> int:
    score = 0
    leg_service = _compact_code(leg.service_number)
    leg_flights = {_compact_code(code) for code in (leg.flight_numbers or []) if _compact_code(code)}
    opt_service = _compact_code(option.get("service_number"))
    opt_flights = {
        _compact_code(str(code))
        for code in (option.get("flight_numbers") or [])
        if _compact_code(str(code))
    }

    if leg_service and (leg_service == opt_service or leg_service in opt_flights):
        score += 100
    if leg_flights and opt_flights and (leg_flights & opt_flights):
        score += 80

    dep_time = (leg.departure_time or "").strip()
    arr_time = (leg.arrival_time or "").strip()
    if dep_time and dep_time == str(option.get("departure_time") or "").strip():
        score += 20
    if arr_time and arr_time == str(option.get("arrival_time") or "").strip():
        score += 20

    dep_hub = (leg.departure_hub or "").strip().upper()
    arr_hub = (leg.arrival_hub or "").strip().upper()
    if dep_hub and dep_hub == str(option.get("departure_hub") or "").strip().upper():
        score += 5
    if arr_hub and arr_hub == str(option.get("arrival_hub") or "").strip().upper():
        score += 5
    return score


def _match_scheduled_option(
    leg: AgentIntercityLegDraft,
    options: list[dict[str, Any]],
) -> dict[str, Any]:
    best_option = options[0]
    best_score = _option_match_score(leg, best_option)
    for option in options[1:]:
        score = _option_match_score(leg, option)
        if score > best_score:
            best_score = score
            best_option = option
    return best_option


def _has_explicit_user_hint(request: TripRequest | None, leg: AgentIntercityLegDraft) -> bool:
    if request is None:
        return False

    leg_from, leg_to = normalize_leg_key(leg.from_city, leg.to_city)
    origin_norm = " ".join((request.origin or "").strip().lower().split())

    outbound_hint = (request.outbound_transit_hint or "").strip()
    if outbound_hint and origin_norm and leg_from == origin_norm:
        return True

    return_hint = (request.return_transit_hint or "").strip()
    if return_hint and origin_norm and leg_to == origin_norm:
        return True

    hint_corpus = _compact_code(f"{outbound_hint} {return_hint} {request.special_notes or ''}")
    if not hint_corpus:
        return False

    candidate_codes = [_compact_code(leg.service_number)]
    candidate_codes.extend(_compact_code(code) for code in (leg.flight_numbers or []))
    return any(len(code) >= 3 and code in hint_corpus for code in candidate_codes)


def _apply_scheduled_option(
    leg: AgentIntercityLegDraft,
    option: dict[str, Any],
    route_data: dict[str, Any],
) -> None:
    service_number = str(option.get("service_number") or "").strip() or leg.service_number
    raw_flight_numbers = option.get("flight_numbers")
    if isinstance(raw_flight_numbers, list) and raw_flight_numbers:
        flight_numbers = [str(code).strip() for code in raw_flight_numbers if str(code).strip()]
    elif service_number:
        flight_numbers = [service_number]
    else:
        flight_numbers = []

    stops_val = option.get("stops")
    leg.carrier = option.get("carrier") or leg.carrier
    leg.service_number = service_number
    leg.flight_numbers = flight_numbers
    leg.departure_hub = option.get("departure_hub") or leg.departure_hub
    leg.arrival_hub = option.get("arrival_hub") or leg.arrival_hub
    leg.departure_time = option.get("departure_time") or leg.departure_time
    leg.arrival_time = option.get("arrival_time") or leg.arrival_time
    leg.arrival_day_offset = int(option.get("arrival_day_offset") or 0)
    leg.stops = int(stops_val) if stops_val is not None else max(len(flight_numbers) - 1, 0) if flight_numbers else None
    leg.is_estimated = False
    leg.booking_url = option.get("booking_url") or route_data.get("booking_url") or leg.booking_url
    leg.booking_token = option.get("booking_token") or leg.booking_token

    if option.get("estimated_duration_hours") is not None:
        leg.estimated_duration_hours = float(option["estimated_duration_hours"])
    elif leg.estimated_duration_hours is None and route_data.get("estimated_duration_hours") is not None:
        leg.estimated_duration_hours = float(route_data["estimated_duration_hours"])

    if option.get("cost_per_person_usd") is not None:
        leg.cost_per_person = float(option["cost_per_person_usd"])
    if leg.estimated_distance_km is None and route_data.get("estimated_distance_km") is not None:
        leg.estimated_distance_km = float(route_data["estimated_distance_km"])


def _strip_unverified_schedule_fields(
    leg: AgentIntercityLegDraft,
    route_data: dict[str, Any] | None,
) -> None:
    # Remove unverified flight numbers synthesized by the LLM when no live schedule or user hint exists.
    leg.carrier = None
    leg.service_number = None
    leg.flight_numbers = []
    leg.stops = None
    leg.booking_token = None
    leg.is_estimated = True
    if route_data:
        leg.booking_url = route_data.get("booking_url") or leg.booking_url
        if leg.estimated_distance_km is None and route_data.get("estimated_distance_km") is not None:
            leg.estimated_distance_km = float(route_data["estimated_distance_km"])
        if leg.estimated_duration_hours is None and route_data.get("estimated_duration_hours") is not None:
            leg.estimated_duration_hours = float(route_data["estimated_duration_hours"])


def hydrate_intercity_legs(
    draft: AgentPlannerDraft,
    verified_routes_by_leg: dict[tuple[str, str], dict[str, Any]],
    request: TripRequest | None = None,
) -> AgentPlannerDraft:
    """Deterministically bind verified flight schedules and booking links onto drafted intercity legs."""
    draft._verified_routes_by_leg = verified_routes_by_leg
    for leg in draft.intercity_legs:
        key = normalize_leg_key(leg.from_city, leg.to_city)
        route_data = verified_routes_by_leg.get(key)
        options = route_data.get("scheduled_options") if isinstance(route_data, dict) else None
        if isinstance(options, list) and options:
            chosen = _match_scheduled_option(leg, options)
            if _has_explicit_user_hint(request, leg) and _option_match_score(leg, chosen) < 80:
                if leg.service_number and not leg.flight_numbers:
                    leg.flight_numbers = [leg.service_number]
                leg.booking_url = route_data.get("booking_url") or leg.booking_url
                continue
            _apply_scheduled_option(leg, chosen, route_data)
            continue

        if _has_explicit_user_hint(request, leg):
            if leg.service_number and not leg.flight_numbers:
                leg.flight_numbers = [leg.service_number]
            if isinstance(route_data, dict):
                leg.booking_url = route_data.get("booking_url") or leg.booking_url
            continue

        _strip_unverified_schedule_fields(
            leg,
            route_data if isinstance(route_data, dict) else None,
        )

    return draft
