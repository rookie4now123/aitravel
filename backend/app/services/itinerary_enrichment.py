from __future__ import annotations

from datetime import date as DateType, timedelta

from app.agents.travel_agent import AgentPlannerDraft
from app.agents.trip_planner_agent import PlannerDraft
from app.schemas.trip import BudgetBreakdown, Itinerary, TravelLeg, TripRequest
from app.services.intercity_service import (
    build_intercity_booking_url,
    estimate_intercity_route,
    extract_primary_city,
    geocode_city_global,
    is_within_city_radius,
)
from app.services.map_service import (
    MAX_HOTEL_RADIUS_KM,
    MAX_LOCAL_ROUTE_KM,
    MAX_MEAL_RADIUS_KM,
    MAX_SPOT_RADIUS_KM,
    enrich_itinerary_with_free_map_data,
    enrich_itinerary_with_map_data,
)
from app.services.media_service import enrich_itinerary_with_free_media_and_pins

TECHNICAL_TIP_PHRASES = (
    "llm",
    "rag",
    "langchain",
    "sqlite",
    "trip_service",
    "source code",
    "rule-based",
    "fallback",
)


def clean_user_tips(tips: list[str], destination: str | None = None) -> list[str]:
    """Filter out internal implementation notes and keep only actionable travel tips."""
    cleaned_tips: list[str] = []
    for tip in tips:
        normalized_tip = tip.strip()
        if not normalized_tip:
            continue
        tip_lower = normalized_tip.lower()
        if any(phrase in tip_lower for phrase in TECHNICAL_TIP_PHRASES):
            continue
        if normalized_tip not in cleaned_tips:
            cleaned_tips.append(normalized_tip)

    if cleaned_tips:
        return cleaned_tips

    place_text = destination or "Destination"
    return [
        f"Prepare rain gear or light jackets based on the real-time weather in {place_text}, as it can feel cooler in the mornings, evenings, and near water.",
        "Older streets, ecological corridors, and stone paths are better explored at a leisurely pace, so it is advisable to choose comfortable and slip-resistant footwear.",
        "Busy attractions are best visited during off-peak hours, allowing for a more relaxed experience with ample time for photos, meals, and transportation.",
    ]


def build_demo_spot_names(destination: str, rag_contexts: list[str], day_count: int) -> list[str]:
    """Choose plausible fallback spot names from RAG contexts when the LLM draft is unavailable."""
    candidate_names: list[str] = []
    joined_lower = "\n".join(rag_contexts).lower()

    for city in ("Krakow", "Prague", "Madrid", "Paris", "Milan", "Barcelona", "Florence"):
        if city.lower() in joined_lower:
            candidate_names.append(f"{city} old town")

    while len(candidate_names) < day_count:
        candidate_names.append(f"{destination} recommended attractions {len(candidate_names) + 1}")

    return candidate_names[:day_count]


def stable_bucket(text: str, modulo: int) -> int:
    """Generate a stable bucket value based on the text for deterministic fallback price variation."""
    return sum(ord(char) for char in text) % modulo if modulo > 0 else 0


def prorate_amounts(total: float, weights: list[float]) -> list[float]:
    """Split the amount according to weights, ensuring the sum equals the original total."""
    if not weights:
        return []

    safe_weights = [max(weight, 0.01) for weight in weights]
    total_cents = max(int(round(total * 100)), 0)
    weight_sum = sum(safe_weights)
    raw_cents = [(total_cents * weight) / weight_sum for weight in safe_weights]
    base_cents = [int(value) for value in raw_cents]
    remainder = total_cents - sum(base_cents)

    ranked_indexes = sorted(
        range(len(raw_cents)),
        key=lambda index: (raw_cents[index] - base_cents[index], -index),
        reverse=True,
    )
    for index in ranked_indexes[:remainder]:
        base_cents[index] += 1

    return [round(value / 100, 2) for value in base_cents]


def estimate_ticket_cost_per_person(spot_name: str, description: str | None = None) -> float:
    """Fallback per-person ticket cost estimate based on spot keywords."""
    text = f"{spot_name} {description or ''}".lower()
    bucket = stable_bucket(text, 4)

    if any(
        keyword in text
        for keyword in ("old city", "old town", "market square", "square", "park", "promenade", "beach", "quarter", "free")
    ):
        return 0.0
    if any(
        keyword in text
        for keyword in ("cathedral", "church", "museum", "gallery", "palace", "castle", "ruins")
    ):
        return round(18.0 + (bucket * 6.0), 2)
    if any(
        keyword in text
        for keyword in ("cableway", "cable car", "boat tour", "cruise", "performance", "tower")
    ):
        return round(35.0 + (bucket * 10.0), 2)
    return round(15.0 + (bucket * 5.0), 2)


def build_hotel_weights(day_count: int, start_date: DateType) -> list[float]:
    """Make fallback hotel costs vary slightly based on weekends and stay pattern."""
    weights: list[float] = []
    for index in range(day_count):
        current_date = start_date + timedelta(days=index)
        weight = 1.0
        if current_date.weekday() in (4, 5):
            weight += 0.18
        if index == day_count - 1:
            weight += 0.08
        if index % 2 == 1:
            weight += 0.05
        weights.append(weight)
    return weights


def build_meal_weights(day_count: int, preferences: list[str]) -> list[float]:
    """Increase fallback meal budget for users who prefer local cuisine."""
    foodie_bonus = (
        0.12
        if any(p.strip().lower() in ("food", "foodie", "cuisine", "gourmet") for p in preferences)
        else 0.0
    )
    return [
        1.0 + foodie_bonus + (0.08 if index == day_count // 2 else 0.0) + ((index % 3) * 0.04)
        for index in range(day_count)
    ]


def build_transport_weights(day_count: int, pace: str | None) -> list[float]:
    """Adjust fallback transport budget slightly based on travel pace and first/last days."""
    pace_val = (pace or "").strip().lower()
    if pace_val in ("compact", "tight", "fast", "fast-paced"):
        pace_bonus = 0.12
    elif pace_val in ("relax", "relaxed", "leisure", "leisurely"):
        pace_bonus = -0.04
    else:
        pace_bonus = 0.04

    return [
        1.0 + pace_bonus + (0.16 if index in (0, day_count - 1) else 0.0) + (index * 0.03)
        for index in range(day_count)
    ]


def apply_route_based_transport_costs(itinerary: Itinerary) -> None:
    """If route distances are available from Maps API, adjust transport costs and durations."""
    for day in itinerary.days:
        for transport in day.transport:
            if transport.estimated_minutes is not None:
                transport.duration = f"{transport.estimated_minutes} minutes"

            if transport.distance_km is None:
                continue

            mode_l = (transport.mode or "").lower()
            if any(k in mode_l for k in ("bus", "tram", "metro", "subway", "transit")):
                cost = max(2.0, 2.0 + (transport.distance_km * 0.25))
            elif "walk" in mode_l:
                cost = 0.0
            elif any(k in mode_l for k in ("charter", "private")):
                cost = 30.0 + (transport.distance_km * 3.8)
            else:
                cost = 10.0 + (transport.distance_km * 2.2)

            transport.estimated_cost = round(cost, 2)


def refresh_budget_breakdown(itinerary: Itinerary) -> Itinerary:
    """
    Deterministic Python accounting: sum all daily line items + inter-city legs
    so category totals and estimated_budget always match with 100% precision.
    """
    apply_route_based_transport_costs(itinerary)

    local_transport_total = sum(item.estimated_cost for day in itinerary.days for item in day.transport)
    intercity_transport_total = sum(leg.estimated_cost for leg in itinerary.intercity_legs)
    transport_total = round(local_transport_total + intercity_transport_total, 2)

    hotel_total = round(
        sum(day.hotel.estimated_cost for day in itinerary.days if day.hotel is not None),
        2,
    )
    meal_total = round(
        sum(item.estimated_cost for day in itinerary.days for item in day.meals),
        2,
    )
    ticket_total = round(
        sum(item.estimated_cost for day in itinerary.days for item in day.spots),
        2,
    )

    other_total = 0.0
    total = round(transport_total + hotel_total + meal_total + ticket_total + other_total, 2)

    itinerary.budget_breakdown = BudgetBreakdown(
        transport=transport_total,
        hotel=hotel_total,
        meals=meal_total,
        tickets=ticket_total,
        other=other_total,
        total=total,
    )
    itinerary.estimated_budget = total
    return itinerary


def default_duration_for_mode(mode: str) -> str:
    mode_l = mode.lower()
    if "walk" in mode_l:
        return "20 minutes"
    if any(k in mode_l for k in ("tram", "metro", "subway", "bus", "transit")):
        return "25 minutes"
    return "20 minutes"


def expand_fallback_day_cities(request: TripRequest, day_count: int) -> list[str]:
    """Build a per-day city list respecting explicit `stop.days` and splitting remaining days evenly."""
    stops = request.destinations or []
    if not stops:
        return [request.destination] * day_count

    specified_total = sum(s.days for s in stops if s.days is not None)
    unspecified_stops = [s for s in stops if s.days is None]
    remaining_days = max(day_count - specified_total, 0)

    auto_alloc: dict[int, int] = {}
    if unspecified_stops:
        base = remaining_days // len(unspecified_stops)
        extra = remaining_days % len(unspecified_stops)
        unspec_idx = 0
        for idx, stop in enumerate(stops):
            if stop.days is None:
                auto_alloc[idx] = (base + (1 if unspec_idx < extra else 0)) if remaining_days > 0 else 0
                unspec_idx += 1

    day_cities: list[str] = []
    for idx, stop in enumerate(stops):
        count = stop.days if stop.days is not None else auto_alloc.get(idx, 0)
        day_cities.extend([stop.city] * count)

    while len(day_cities) < day_count:
        day_cities.append(stops[-1].city)

    return day_cities[:day_count]


def build_intercity_legs(
    request: TripRequest,
    llm_draft: PlannerDraft | AgentPlannerDraft | None,
    day_count: int,
    travelers: int,
    fallback_day_cities: list[str] | None = None,
) -> list[TravelLeg]:
    """Assemble door-to-door inter-city legs with exact group costs, coordinates, and booking links."""
    draft_legs = getattr(llm_draft, "intercity_legs", None) or []
    legs: list[TravelLeg] = []

    if draft_legs:
        for leg in draft_legs:
            g_from = geocode_city_global(leg.from_city)
            g_to = geocode_city_global(leg.to_city)
            group_cost = round(float(leg.cost_per_person or 0.0) * travelers, 2)
            dep_day = max(1, min(day_count, int(leg.departure_day)))
            dep_date = request.start_date + timedelta(days=dep_day - 1)
            dep_date_str = dep_date.isoformat()
            legs.append(
                TravelLeg(
                    from_city=leg.from_city,
                    to_city=leg.to_city,
                    mode=(leg.mode or "flight").strip().lower(),
                    departure_day=dep_day,
                    departure_date=dep_date,
                    carrier=getattr(leg, "carrier", None),
                    service_number=getattr(leg, "service_number", None),
                    flight_numbers=list(getattr(leg, "flight_numbers", None) or []),
                    departure_hub=getattr(leg, "departure_hub", None),
                    arrival_hub=getattr(leg, "arrival_hub", None),
                    departure_time=getattr(leg, "departure_time", None),
                    arrival_time=getattr(leg, "arrival_time", None),
                    arrival_day_offset=int(getattr(leg, "arrival_day_offset", 0) or 0),
                    stops=getattr(leg, "stops", None),
                    is_estimated=bool(getattr(leg, "is_estimated", True)),
                    estimated_distance_km=leg.estimated_distance_km,
                    estimated_duration_hours=leg.estimated_duration_hours,
                    estimated_cost=group_cost,
                    from_latitude=g_from["latitude"] if g_from else None,
                    from_longitude=g_from["longitude"] if g_from else None,
                    to_latitude=g_to["latitude"] if g_to else None,
                    to_longitude=g_to["longitude"] if g_to else None,
                    booking_url=(
                        getattr(leg, "booking_url", None)
                        or build_intercity_booking_url(
                            leg.from_city,
                            leg.to_city,
                            leg.mode,
                            departure_date=dep_date_str,
                        )
                    ),
                    booking_token=getattr(leg, "booking_token", None),
                    notes=leg.notes or None,
                )
            )
        return legs

    stops = [s.city for s in request.destinations]
    has_origin = bool(request.origin and request.origin.strip())
    chain = ([request.origin, *stops] + ([request.origin] if request.return_to_origin else [])) if has_origin else stops
    if len(chain) < 2:
        return []

    day_cities = fallback_day_cities or expand_fallback_day_cities(request, day_count)
    stop_start_days: list[int] = []
    search_idx = 0
    for stop_city in stops:
        target = stop_city.strip().lower()
        found_idx: int | None = None
        for idx in range(search_idx, len(day_cities)):
            if day_cities[idx].strip().lower() == target:
                found_idx = idx
                break
        if found_idx is not None:
            stop_start_days.append(found_idx + 1)
            cursor = found_idx + 1
            while cursor < len(day_cities) and day_cities[cursor].strip().lower() == target:
                cursor += 1
            search_idx = cursor
        else:
            prev_day = stop_start_days[-1] if stop_start_days else 1
            stop_start_days.append(min(day_count, max(1, prev_day)))

    leg_count = len(chain) - 1
    for i in range(leg_count):
        a, b = chain[i], chain[i + 1]
        if a.strip().lower() == b.strip().lower():
            continue
        if has_origin:
            if i == 0:
                dep_day = 1
            elif request.return_to_origin and i == leg_count - 1:
                dep_day = day_count
            elif i < len(stop_start_days):
                dep_day = stop_start_days[i]
            else:
                dep_day = max(1, min(day_count, round((i / leg_count) * day_count) + 1))
        else:
            stop_idx = i + 1
            if stop_idx < len(stop_start_days):
                dep_day = stop_start_days[stop_idx]
            else:
                dep_day = max(1, min(day_count, round(((i + 1) / leg_count) * day_count)))

        dep_date = request.start_date + timedelta(days=max(dep_day - 1, 0))
        dep_date_str = dep_date.isoformat()
        est = estimate_intercity_route(
            a,
            b,
            preferred_mode=request.intercity_transport,
            travelers=travelers,
            departure_date=dep_date_str,
        )
        scheduled_options = est.get("scheduled_options") or []
        top_opt = scheduled_options[0] if scheduled_options else None

        legs.append(
            TravelLeg(
                from_city=est["from_city"],
                to_city=est["to_city"],
                mode=est["recommended_mode"],
                departure_day=dep_day,
                departure_date=dep_date,
                carrier=top_opt.get("carrier") if top_opt else None,
                service_number=top_opt.get("service_number") if top_opt else None,
                flight_numbers=list(top_opt.get("flight_numbers") or []) if top_opt else [],
                departure_hub=top_opt.get("departure_hub") if top_opt else None,
                arrival_hub=top_opt.get("arrival_hub") if top_opt else None,
                departure_time=top_opt.get("departure_time") if top_opt else None,
                arrival_time=top_opt.get("arrival_time") if top_opt else None,
                arrival_day_offset=int(top_opt.get("arrival_day_offset") or 0) if top_opt else 0,
                stops=top_opt.get("stops") if top_opt else None,
                is_estimated=bool(est.get("is_estimated", top_opt is None)),
                estimated_distance_km=est["estimated_distance_km"],
                estimated_duration_hours=est["estimated_duration_hours"],
                estimated_cost=round(float(est["estimated_group_cost_usd"]), 2),
                from_latitude=est["from_latitude"],
                from_longitude=est["from_longitude"],
                to_latitude=est["to_latitude"],
                to_longitude=est["to_longitude"],
                booking_url=est["booking_url"],
                booking_token=top_opt.get("booking_token") if top_opt else None,
                notes="; ".join(est["warnings"]) if est["warnings"] else f"Estimated {est['recommended_mode']} leg",
            )
        )
    return legs


def sanitize_itinerary_coordinates(itinerary: Itinerary) -> Itinerary:
    """Clear any spot, meal, hotel, or local transport metadata outside its day's destination city."""
    city_geo_cache: dict[str, dict | None] = {}

    def resolve_city_geo(city_name: str) -> dict | None:
        key = city_name.strip().lower()
        if key not in city_geo_cache:
            city_geo_cache[key] = geocode_city_global(city_name) if key else None
        return city_geo_cache[key]

    for day in itinerary.days:
        day_city = extract_primary_city(day.city or itinerary.destination)
        if not day_city:
            continue
        day_city_geo = resolve_city_geo(day_city)

        for spot in day.spots:
            if spot.latitude is not None and spot.longitude is not None:
                if not is_within_city_radius(
                    spot.latitude,
                    spot.longitude,
                    day_city,
                    max_km=MAX_SPOT_RADIUS_KM,
                    city_geo=day_city_geo,
                ):
                    spot.latitude = None
                    spot.longitude = None
                    spot.address = None
                    spot.poi_id = None

        for meal in day.meals:
            if meal.latitude is not None and meal.longitude is not None:
                if not is_within_city_radius(
                    meal.latitude,
                    meal.longitude,
                    day_city,
                    max_km=MAX_MEAL_RADIUS_KM,
                    city_geo=day_city_geo,
                ):
                    meal.latitude = None
                    meal.longitude = None
                    meal.address = None

        if day.hotel is not None and day.hotel.latitude is not None and day.hotel.longitude is not None:
            if not is_within_city_radius(
                day.hotel.latitude,
                day.hotel.longitude,
                day_city,
                max_km=MAX_HOTEL_RADIUS_KM,
                city_geo=day_city_geo,
            ):
                day.hotel.latitude = None
                day.hotel.longitude = None
                day.hotel.address = None

        for tr in day.transport:
            if tr.distance_km is not None and tr.distance_km > MAX_LOCAL_ROUTE_KM:
                tr.distance_km = None
                tr.estimated_minutes = None
                tr.duration = default_duration_for_mode(tr.mode)

    return itinerary


def maybe_enrich_itinerary_with_map_data(
    itinerary: Itinerary,
    *,
    city: str | None = None,
    verified_places_by_city: dict | None = None,
    enable_google_maps: bool = False,
    enable_free_map: bool = True,
    enable_free_media: bool = True,
) -> Itinerary:
    """Optionally enrich the itinerary with Google Maps or free OSM coordinates, then refresh exact budget totals."""
    if enable_google_maps:
        try:
            itinerary = enrich_itinerary_with_map_data(itinerary, city=city)
        except Exception:
            pass

    if enable_free_map:
        try:
            itinerary = enrich_itinerary_with_free_map_data(
                itinerary,
                city=city,
                verified_places_by_city=verified_places_by_city,
            )
        except Exception:
            pass
    elif verified_places_by_city:
        try:
            itinerary = enrich_itinerary_with_free_map_data(
                itinerary,
                city=city,
                verified_places_by_city=verified_places_by_city,
                max_lookups=0,
            )
        except Exception:
            pass

    if enable_free_media:
        try:
            itinerary = enrich_itinerary_with_free_media_and_pins(itinerary)
        except Exception:
            pass

    itinerary = sanitize_itinerary_coordinates(itinerary)
    return refresh_budget_breakdown(itinerary)
