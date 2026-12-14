from __future__ import annotations

from datetime import date as DateType, timedelta
import math
import re
import unicodedata
from uuid import uuid4

from app.agents.travel_agent import AgentPlannerDraft, EventCallback, run_travel_planner_agent
from app.agents.trip_planner_agent import (
    PlannerDraft,
    collect_trip_context,
    generate_day_edit_draft,
    generate_planner_draft,
)
from app.core.config import ENABLE_FREE_MAP_ENRICHMENT, ENABLE_GOOGLE_MAPS_ENRICHMENT, ENABLE_FREE_MEDIA_AND_PIN_ENRICHMENT, LLM_MODEL
from app.schemas.trip import (
    BudgetBreakdown,
    DayPlan,
    HotelItem,
    Itinerary,
    MealItem,
    SpotItem,
    TransportItem,
    TravelLeg,
    TripEditRequest,
    TripRequest,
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
from app.services.observability_service import AgentRunTracker, record_run
from app.services.memory_service import (
    extract_and_save_memories_from_trip,
    retrieve_relevant_memories,
)
from app.services.intercity_service import (
    build_intercity_booking_url,
    estimate_intercity_route,
    extract_primary_city,
    geocode_city_global,
    is_within_city_radius,
)
from app.core.i18n import get_language_name, resolve_language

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


def _build_trip_id(destination: str, start_date: DateType) -> str:
    """Create a unique, URL-safe trip_id."""
    ascii_dest = (
        unicodedata.normalize("NFKD", destination)
        .encode("ascii", "ignore")
        .decode("ascii")
        .lower()
    )
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_dest).strip("-") or "trip"
    return f"trip_{slug}_{start_date.isoformat()}_{uuid4().hex[:8]}"


def _clean_user_tips(tips: list[str], destination: str | None = None) -> list[str]:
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


def _build_demo_spot_names(destination: str, rag_contexts: list[str], day_count: int) -> list[str]:
    """Choose plausible fallback spot names from RAG contexts when the LLM draft is unavailable."""
    candidate_names: list[str] = []
    joined_lower = "\n".join(rag_contexts).lower()

    for city in ("Krakow", "Prague", "Madrid", "Paris", "Milan", "Barcelona", "Florence"):
        if city.lower() in joined_lower:
            candidate_names.append(f"{city} old town")

    while len(candidate_names) < day_count:
        candidate_names.append(f"{destination} recommended attractions {len(candidate_names) + 1}")

    return candidate_names[:day_count]


def _stable_bucket(text: str, modulo: int) -> int:
    """Generate a stable bucket value based on the text for deterministic fallback price variation."""
    return sum(ord(char) for char in text) % modulo if modulo > 0 else 0


def _prorate_amounts(total: float, weights: list[float]) -> list[float]:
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


def _estimate_ticket_cost_per_person(spot_name: str, description: str | None = None) -> float:
    """Fallback per-person ticket cost estimate based on spot keywords."""
    text = f"{spot_name} {description or ''}".lower()
    bucket = _stable_bucket(text, 4)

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


def _build_hotel_weights(day_count: int, start_date: DateType) -> list[float]:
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


def _build_meal_weights(day_count: int, preferences: list[str]) -> list[float]:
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


def _build_transport_weights(day_count: int, pace: str | None) -> list[float]:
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


def _apply_route_based_transport_costs(itinerary: Itinerary) -> None:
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


def _refresh_budget_breakdown(itinerary: Itinerary) -> Itinerary:
    """
    Deterministic Python accounting: sum all daily line items + inter-city legs
    so category totals and estimated_budget always match with 100% precision.
    """
    _apply_route_based_transport_costs(itinerary)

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

def _build_intercity_legs(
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
            legs.append(
                TravelLeg(
                    from_city=leg.from_city,
                    to_city=leg.to_city,
                    mode=(leg.mode or "flight").strip().lower(),
                    departure_day=leg.departure_day,
                    estimated_distance_km=leg.estimated_distance_km,
                    estimated_duration_hours=leg.estimated_duration_hours,
                    estimated_cost=group_cost,
                    from_latitude=g_from["latitude"] if g_from else None,
                    from_longitude=g_from["longitude"] if g_from else None,
                    to_latitude=g_to["latitude"] if g_to else None,
                    to_longitude=g_to["longitude"] if g_to else None,
                    booking_url=build_intercity_booking_url(leg.from_city, leg.to_city, leg.mode),
                    notes=leg.notes or None,
                )
            )
        return legs

    # Deterministic fallback legs if LLM was offline on a multi-city / origin trip
    stops = [s.city for s in request.destinations]
    has_origin = bool(request.origin and request.origin.strip())
    chain = ([request.origin, *stops] + ([request.origin] if request.return_to_origin else [])) if has_origin else stops
    if len(chain) < 2:
        return []

    day_cities = fallback_day_cities or _expand_fallback_day_cities(request, day_count)
    # Locate the 1-indexed start day for each destination stop along the itinerary timeline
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
            # Advance search cursor past contiguous days of this stop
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
        est = estimate_intercity_route(
            a,
            b,
            preferred_mode=request.intercity_transport,
            travelers=travelers,
        )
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

        legs.append(
            TravelLeg(
                from_city=est["from_city"],
                to_city=est["to_city"],
                mode=est["recommended_mode"],
                departure_day=dep_day,
                estimated_distance_km=est["estimated_distance_km"],
                estimated_duration_hours=est["estimated_duration_hours"],
                estimated_cost=round(float(est["estimated_group_cost_usd"]), 2),
                from_latitude=est["from_latitude"],
                from_longitude=est["from_longitude"],
                to_latitude=est["to_latitude"],
                to_longitude=est["to_longitude"],
                booking_url=est["booking_url"],
                notes="; ".join(est["warnings"]) if est["warnings"] else f"Estimated {est['recommended_mode']} leg",
            )
        )
    return legs

def _sanitize_itinerary_coordinates(itinerary: Itinerary) -> Itinerary:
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
                tr.duration = _default_duration_for_mode(tr.mode)

    return itinerary


def _maybe_enrich_itinerary_with_map_data(
    itinerary: Itinerary,
    city: str | None = None,
    verified_places_by_city: dict | None = None,
) -> Itinerary:
    """Optionally enrich the itinerary with Google Maps or free OSM coordinates, then refresh exact budget totals."""
    if ENABLE_GOOGLE_MAPS_ENRICHMENT:
        try:
            itinerary = enrich_itinerary_with_map_data(itinerary, city=city)
        except Exception:
            pass

    if ENABLE_FREE_MAP_ENRICHMENT:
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

    if ENABLE_FREE_MEDIA_AND_PIN_ENRICHMENT:
        try:
            itinerary = enrich_itinerary_with_free_media_and_pins(itinerary)
        except Exception:
            pass

    itinerary = _sanitize_itinerary_coordinates(itinerary)
    return _refresh_budget_breakdown(itinerary)


def _default_duration_for_mode(mode: str) -> str:
    mode_l = mode.lower()
    if "walk" in mode_l:
        return "20 minutes"
    if any(k in mode_l for k in ("tram", "metro", "subway", "bus", "transit")):
        return "25 minutes"
    return "20 minutes"


def _expand_fallback_day_cities(request: TripRequest, day_count: int) -> list[str]:
    """Build a per-day city list respecting explicit `stop.days` and splitting remaining days evenly."""
    stops = request.destinations or []
    if not stops:
        return [request.destination] * day_count

    specified_total = sum(s.days for s in stops if s.days is not None)
    unspecified_stops = [s for s in stops if s.days is None]
    remaining_days = max(day_count - specified_total, 0)

    # Distribute remaining days across stops that didn't specify exact days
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


DEFAULT_SPOT_TIME_SLOTS = [
    ("09:30", "11:30"),
    ("13:30", "15:30"),
    ("16:00", "18:00"),
    ("19:00", "20:30"),
    ("20:45", "22:00"),
]


def _normalize_time_str(value: str | None, fallback: str) -> str:
    if not value:
        return fallback
    cleaned = value.strip()
    return cleaned if len(cleaned) == 5 and cleaned[2] == ":" else fallback


def _assemble_itinerary_from_draft(
    request: TripRequest,
    rag_contexts: list[str],
    llm_draft: PlannerDraft | AgentPlannerDraft | None,
    day_count: int,
    extra_source_notes: list[str] | None = None,
) -> Itinerary:
    """Assemble a complete single-city or multi-city Itinerary with Hybrid Budget & Logistics accounting."""
    travelers = max(request.travelers, 1)
    rooms = max(math.ceil(travelers / 2), 1)
    stop_cities = [s.city for s in request.destinations] or [request.destination]
    fallback_day_cities = _expand_fallback_day_cities(request, day_count)
    fallback_spot_names = _build_demo_spot_names(request.destination, rag_contexts, day_count)
    
    # Build inter-city legs first so fallback budget allocation accounts for flights/trains/cars/vessels
    intercity_legs = _build_intercity_legs(
        request,
        llm_draft,
        day_count,
        travelers,
        fallback_day_cities=fallback_day_cities,
    )
    intercity_sum = round(sum(leg.estimated_cost for leg in intercity_legs), 2)

    pace_val = (request.pace or "").strip().lower()
    if pace_val in ("relax", "relaxed", "leisure", "leisurely"):
        pace_multiplier = 0.85
    elif pace_val in ("compact", "tight", "fast", "fast-paced"):
        pace_multiplier = 0.96
    else:
        pace_multiplier = 0.90

    raw_days: list[dict[str, object]] = []
    for index in range(day_count):
        day_number = index + 1
        current_date = request.start_date + timedelta(days=index)
        llm_day = None
        if llm_draft is not None:
            llm_day = next((item for item in llm_draft.days if item.day_index == day_number), None)

        day_city = (getattr(llm_day, "city", None) or "").strip() or fallback_day_cities[index]

        theme = (
            llm_day.theme
            if llm_day is not None
            else f"{day_city} Day {day_number} - curated full-day exploration"
        )
        daily_note = (
            llm_day.daily_note
            if llm_day is not None
            else "Enjoy a balanced morning-to-evening flow; adjust timing based on energy and weather."
        )

        # Build multi-spot list (supports new AgentDayDraft.spots, legacy PlannerDayDraft.spot_name, and 2-spot fallback)
        day_spots: list[SpotItem] = []
        llm_spots = getattr(llm_day, "spots", None) if llm_day is not None else None
        if llm_spots:
            for s_idx, s in enumerate(llm_spots):
                default_start, default_end = DEFAULT_SPOT_TIME_SLOTS[
                    min(s_idx, len(DEFAULT_SPOT_TIME_SLOTS) - 1)
                ]
                ticket_pp = (
                    float(s.ticket_cost_per_person)
                    if getattr(s, "ticket_cost_per_person", None) is not None
                    else _estimate_ticket_cost_per_person(s.name, s.description)
                )
                day_spots.append(
                    SpotItem(
                        name=s.name.strip(),
                        start_time=_normalize_time_str(getattr(s, "start_time", None), default_start),
                        end_time=_normalize_time_str(getattr(s, "end_time", None), default_end),
                        description=(s.description or "").strip(),
                        estimated_cost=round(ticket_pp * travelers, 2),
                        location=day_city,
                    )
                )
        elif llm_day is not None and hasattr(llm_day, "spot_name"):
            # Backward compatibility with legacy trip_planner_agent.py workflow
            ticket_pp = (
                float(llm_day.ticket_cost_per_person)
                if getattr(llm_day, "ticket_cost_per_person", None) is not None
                else _estimate_ticket_cost_per_person(llm_day.spot_name, llm_day.spot_description)
            )
            day_spots.append(
                SpotItem(
                    name=llm_day.spot_name,
                    start_time="10:00",
                    end_time="12:30",
                    description=llm_day.spot_description,
                    estimated_cost=round(ticket_pp * travelers, 2),
                    location=day_city,
                )
            )
        else:
            fb_name = (
                f"{day_city} recommended attractions {day_number}"
                if len(stop_cities) > 1
                else fallback_spot_names[index]
            )
            day_spots = [
                SpotItem(
                    name=fb_name,
                    start_time="10:00",
                    end_time="12:30",
                    description="Morning historic exploration tailored to local guides and weather.",
                    estimated_cost=round(_estimate_ticket_cost_per_person(fb_name) * travelers, 2),
                    location=day_city,
                ),
                SpotItem(
                    name=f"{day_city} Evening Promenade & Sunset Viewpoint",
                    start_time="15:30",
                    end_time="17:30",
                    description="Relaxed afternoon stroll and golden-hour views before dinner.",
                    estimated_cost=0.0,
                    location=day_city,
                ),
            ]

        # Build multi-meal list (supports new AgentDayDraft.meals, legacy PlannerDayDraft.meal_name, and 2-meal fallback)
        llm_meals = getattr(llm_day, "meals", None) if llm_day is not None else None
        resolved_meals: list[MealItem] = []
        missing_meal_cost_indices: list[int] = []
        has_any_llm_meal_cost = False
        if llm_meals:
            for m_idx, m in enumerate(llm_meals):
                raw_cost_pp = getattr(m, "cost_per_person", None)
                if raw_cost_pp is not None:
                    has_any_llm_meal_cost = True
                    m_cost = round(float(raw_cost_pp) * travelers, 2)
                else:
                    m_cost = 0.0
                    missing_meal_cost_indices.append(m_idx)
                resolved_meals.append(
                    MealItem(
                        name=m.name.strip(),
                        meal_type=(getattr(m, "meal_type", None) or "lunch").strip().lower(),
                        estimated_cost=max(m_cost, 0.0),
                        notes=m.notes.strip() if getattr(m, "notes", None) else None,
                    )
                )
        elif llm_day is not None and hasattr(llm_day, "meal_name"):
            m_pp = getattr(llm_day, "meal_cost_per_person", None)
            if m_pp is not None:
                has_any_llm_meal_cost = True
            else:
                missing_meal_cost_indices.append(0)
            resolved_meals.append(
                MealItem(
                    name=llm_day.meal_name,
                    meal_type="lunch",
                    estimated_cost=round(float(m_pp) * travelers, 2) if m_pp is not None else 0.0,
                    notes=llm_day.meal_notes,
                )
            )
        else:
            missing_meal_cost_indices = [0, 1]
            resolved_meals = [
                MealItem(
                    name=f"{day_city} Local Bistro (Lunch)",
                    meal_type="lunch",
                    estimated_cost=0.0,
                    notes="Regional specialties for midday refueling.",
                ),
                MealItem(
                    name=f"{day_city} Traditional Kitchen (Dinner)",
                    meal_type="dinner",
                    estimated_cost=0.0,
                    notes="Relaxed evening dinner matching your preferences.",
                ),
            ]

        llm_hotel = (
            round(float(llm_day.hotel_cost_per_night) * rooms, 2)
            if llm_day is not None and getattr(llm_day, "hotel_cost_per_night", None) is not None
            else None
        )
        llm_transport = (
            round(float(llm_day.transport_cost_per_person) * travelers, 2)
            if llm_day is not None and getattr(llm_day, "transport_cost_per_person", None) is not None
            else None
        )

        hotel_name_val = getattr(llm_day, "hotel_name", None) if llm_day is not None else None
        transport_mode_val = getattr(llm_day, "transport_mode", None) if llm_day is not None else None

        raw_days.append(
            {
                "day_index": day_number,
                "date": current_date,
                "city": day_city,
                "theme": theme,
                "spots": day_spots,
                "meals": resolved_meals,
                "has_any_llm_meal_cost": has_any_llm_meal_cost,
                "missing_meal_cost_indices": missing_meal_cost_indices,
                "daily_note": daily_note,
                "ticket_cost": round(sum(s.estimated_cost for s in day_spots), 2),
                "llm_hotel_cost": llm_hotel,
                "llm_transport_cost": llm_transport,
                "hotel_name": hotel_name_val.strip() if hotel_name_val and hotel_name_val.strip() else None,
                "transport_mode": (
                    transport_mode_val.strip().lower()
                    if transport_mode_val and transport_mode_val.strip()
                    else "public transit"
                ),
            }
        )

    ticket_sum = round(sum(float(d["ticket_cost"]) for d in raw_days), 2)
    target_total = request.budget * pace_multiplier
    allocatable_budget = max(target_total - ticket_sum - intercity_sum, request.budget * 0.35)

    hotel_level = request.hotel_level or "Comfort"
    hl = hotel_level.strip().lower()
    if any(k in hl for k in ("luxury", "deluxe")):
        hotel_ratio = 0.62
    elif any(k in hl for k in ("premium", "upscale", "high-end")):
        hotel_ratio = 0.56
    elif any(k in hl for k in ("economy", "budget")):
        hotel_ratio = 0.40
    else:
        hotel_ratio = 0.50

    meal_ratio = (
        0.28
        if any(p.strip().lower() in ("food", "foodie", "cuisine", "gourmet") for p in request.preferences)
        else 0.22
    )
    transport_ratio = max(0.10, 1 - hotel_ratio - meal_ratio)
    ratio_sum = hotel_ratio + meal_ratio + transport_ratio

    fallback_daily_hotels = _prorate_amounts(
        allocatable_budget * hotel_ratio / ratio_sum,
        _build_hotel_weights(day_count, request.start_date),
    )
    fallback_daily_meals = _prorate_amounts(
        allocatable_budget * meal_ratio / ratio_sum,
        _build_meal_weights(day_count, request.preferences),
    )
    fallback_daily_transports = _prorate_amounts(
        allocatable_budget * transport_ratio / ratio_sum,
        _build_transport_weights(day_count, request.pace),
    )

    days: list[DayPlan] = []
    used_llm_pricing = False
    for index, raw_day in enumerate(raw_days):
        day_city = str(raw_day["city"])
        day_spots: list[SpotItem] = list(raw_day["spots"])  # type: ignore[arg-type]
        day_meals: list[MealItem] = list(raw_day["meals"])  # type: ignore[arg-type]
        missing_indices: list[int] = list(raw_day["missing_meal_cost_indices"])  # type: ignore[arg-type]
        if missing_indices and day_meals:
            if not raw_day["has_any_llm_meal_cost"]:
                split_costs = _prorate_amounts(fallback_daily_meals[index], [1.0] * len(missing_indices))
                for pos, meal_idx in enumerate(missing_indices):
                    day_meals[meal_idx].estimated_cost = split_costs[pos]
            else:
                per_missing = round(fallback_daily_meals[index] / max(len(day_meals), 1), 2)
                for meal_idx in missing_indices:
                    day_meals[meal_idx].estimated_cost = per_missing

        is_return_departure_day = (
            index == day_count - 1
            and day_count > 1
            and bool(request.origin and request.origin.strip())
            and request.return_to_origin
            and raw_day["hotel_name"] is None
            and (raw_day["llm_hotel_cost"] is None or float(raw_day["llm_hotel_cost"]) <= 0)
        )
        hotel_item: HotelItem | None = None
        hotel_name_for_transport = f"{day_city} downtown"
        if not is_return_departure_day:
            hotel_name = str(raw_day["hotel_name"] or f"{day_city} {hotel_level} accommodation {index + 1}")
            hotel_cost = (
                float(raw_day["llm_hotel_cost"])
                if raw_day["llm_hotel_cost"] is not None
                else fallback_daily_hotels[index]
            )
            hotel_item = HotelItem(
                name=hotel_name,
                level=hotel_level,
                estimated_cost=hotel_cost,
                location=f"{day_city} downtown",
            )
            hotel_name_for_transport = hotel_name

        transport_mode = str(raw_day["transport_mode"])
        transport_cost = (
            float(raw_day["llm_transport_cost"])
            if raw_day["llm_transport_cost"] is not None
            else fallback_daily_transports[index]
        )
        if raw_day["has_any_llm_meal_cost"] or any(
            raw_day[key] is not None
            for key in ("llm_hotel_cost", "llm_transport_cost")
        ):
            used_llm_pricing = True

        first_spot_name = day_spots[0].name if day_spots else day_city
        day_plan = DayPlan(
            day_index=int(raw_day["day_index"]),
            date=raw_day["date"],
            city=day_city,
            theme=str(raw_day["theme"]),
            spots=day_spots,
            meals=day_meals,
            hotel=hotel_item,
            transport=[
                TransportItem(
                    mode=transport_mode,
                    from_place=hotel_name_for_transport,
                    to_place=first_spot_name,
                    estimated_cost=transport_cost,
                    duration=_default_duration_for_mode(transport_mode),
                )
            ],
            notes=[
                f"Current travel pace: {request.pace or 'moderate'}",
                str(raw_day["daily_note"]),
            ],
        )
        days.append(day_plan)

    preference_text = ", ".join(request.preferences) if request.preferences else "standard travel experience"
    source_notes = ["Itinerary is assembled by trip_service.py."]
    if extra_source_notes:
        source_notes.extend(extra_source_notes)
    source_notes.extend(rag_contexts[:2])

    tips = (
        list(llm_draft.tips)
        if llm_draft is not None and llm_draft.tips
        else [
            f"Prepare rain gear or layered clothing based on real-time weather in {request.destination}.",
            "Historic districts and walking routes are best explored at a leisurely pace—choose comfortable footwear.",
        ]
    )
    if any(
        ("riding" in (context or "").lower())
        or any(k in (context or "").lower() for k in ("cycle", "cycling", "bike"))
        for context in rag_contexts
    ):
        tips.append("Local guides mention nearby cycling routes suitable for riding; consider as a backup for day 2 or 3.")

    packing_tips = [
        tip.strip()
        for tip in (getattr(llm_draft, "packing_tips", None) or [])
        if tip and tip.strip()
    ]

    summary = (
        llm_draft.summary
        if llm_draft is not None
        else f"This is a {day_count}-day itinerary for {request.destination} with preference focus: {preference_text}."
    )

    itinerary = Itinerary(
        trip_id=_build_trip_id(request.destination, request.start_date),
        destination=request.destination,
        origin=request.origin,
        destinations=stop_cities,
        summary=summary,
        intercity_legs=intercity_legs,
        language=resolve_language(request.language),
        days=days,
        estimated_budget=0.0,
        budget_breakdown=BudgetBreakdown(),
        tips=_clean_user_tips(tips, request.destination),
        packing_tips=packing_tips,
        source_notes=source_notes,
    )
    itinerary = _maybe_enrich_itinerary_with_map_data(
        itinerary,
        city=stop_cities[0] if len(stop_cities) == 1 else None,
        verified_places_by_city=getattr(llm_draft, "_verified_places_by_city", None),
    )

    if used_llm_pricing and request.budget > 0 and itinerary.estimated_budget > request.budget:
        overrun = round(itinerary.estimated_budget - request.budget, 2)
        itinerary.tips.append(
            f"Budget alert: realistic estimated cost (${itinerary.estimated_budget:.2f}) for {travelers} "
            f"traveler(s) is ${overrun:.2f} above your ${request.budget:.2f} target. "
            "Consider economy lodging, public transit, or adjusting inter-city fares to stay under budget."
        )

    return itinerary

def generate_trip_itinerary(request: TripRequest) -> Itinerary:
    """Workflow endpoint service: single-shot structured draft via trip_planner_agent.py."""
    day_count = max((request.end_date - request.start_date).days + 1, 1)
    rag_contexts = collect_trip_context(
        destination=request.destination,
        preferences=request.preferences,
        pace=request.pace,
        special_notes=request.special_notes,
    )
    llm_draft = generate_planner_draft(request, rag_contexts, day_count)
    return _assemble_itinerary_from_draft(
        request=request,
        rag_contexts=rag_contexts,
        llm_draft=llm_draft,
        day_count=day_count,
    )


def generate_agent_trip_itinerary(
    request: TripRequest,
    on_event: EventCallback | None = None,
    tracker: AgentRunTracker | None = None,
) -> Itinerary:
    """Agent endpoint service: worldwide 5-tool + Critic agent with Option 2 Guest/Member memory."""
    day_count = max((request.end_date - request.start_date).days + 1, 1)
    owns_tracker = tracker is None
    active_tracker = tracker or AgentRunTracker(
        endpoint="agent_generate",
        model=LLM_MODEL,
        destination=request.destination,
    )

    # Option 2 Memory Resolution:
    # - Registered member (user_id present) -> semantic recall from SQLite `user_memories`
    # - Unregistered visitor (user_id is None) -> use browser-provided `guest_memories` (0 DB writes!)
    memory_lines: list[str] = []
    if request.user_id:
        try:
            query_text = f"{request.destination} {' '.join(request.preferences)} {request.special_notes or ''}"
            recalled = retrieve_relevant_memories(request.user_id, query_text, top_k=6)
            memory_lines = [f"[{m.category}] {m.content}" for m in recalled]
            if memory_lines and on_event is not None:
                on_event(
                    "progress",
                    {
                        "stage": "memory_recall",
                        "source": "member_db",
                        "count": len(memory_lines),
                        "message": f"Recalled {len(memory_lines)} saved preference(s) from your account memory.",
                        "elapsed_ms": active_tracker.elapsed_ms(),
                    },
                )
        except Exception:
            memory_lines = []
    elif request.guest_memories:
        memory_lines = list(request.guest_memories)
        if on_event is not None:
            on_event(
                "progress",
                {
                    "stage": "memory_recall",
                    "source": "guest_local",
                    "count": len(memory_lines),
                    "message": f"Applied {len(memory_lines)} preference(s) from your browser memory (guest mode).",
                    "elapsed_ms": active_tracker.elapsed_ms(),
                },
            )

    llm_draft, agent_notes = run_travel_planner_agent(
        request,
        day_count,
        on_event=on_event,
        tracker=active_tracker,
        user_memories=memory_lines,
    )

    fallback_rag_contexts = (
        collect_trip_context(
            destination=request.destination,
            preferences=request.preferences,
            pace=request.pace,
            special_notes=request.special_notes,
        )
        if llm_draft is None
        else []
    )

    if on_event is not None:
        on_event(
            "progress",
            {
                "stage": "assembling",
                "message": "Calculating exact group budget (including inter-city legs) and finalizing itinerary...",
                "elapsed_ms": active_tracker.elapsed_ms(),
            },
        )

    itinerary = _assemble_itinerary_from_draft(
        request=request,
        rag_contexts=fallback_rag_contexts,
        llm_draft=llm_draft,
        day_count=day_count,
        extra_source_notes=agent_notes,
    )

    # Only persist memories in SQLite for registered users (never for visitors!)
    if request.user_id:
        try:
            extract_and_save_memories_from_trip(request.user_id, request, itinerary)
        except Exception:
            pass

    if owns_tracker:
        metrics = active_tracker.finalize()
        record_run(metrics)
        itinerary.source_notes.append(
            f"[Agent Metrics] run={metrics.run_id}, duration={metrics.total_duration_ms}ms, "
            f"llm_calls={metrics.llm_call_count}, tools={metrics.tool_call_count}, "
            f"tokens={metrics.total_tokens}, est_cost=${metrics.estimated_cost_usd:.5f}"
        )
        if on_event is not None:
            on_event("metrics", metrics.model_dump(mode="json"))

    return itinerary

def _clear_spot_geo_fields(spot: SpotItem) -> None:
    """Clear stale location/image metadata when a spot is replaced."""
    spot.image_url = None
    spot.address = None
    spot.latitude = None
    spot.longitude = None
    spot.poi_id = None


def edit_trip_itinerary(
    request: TripEditRequest,
    tracker: AgentRunTracker | None = None,
) -> Itinerary:
    """Prefer using an LLM to edit a single day's plan; fall back to rule-based edits if unsuccessful."""
    updated_itinerary = request.current_itinerary.model_copy(deep=True)
    if request.trip_id:
        updated_itinerary.trip_id = request.trip_id
    target_lang = resolve_language(request.language, updated_itinerary.language)
    updated_itinerary.language = target_lang
    if target_lang != "en":
        lang_name = get_language_name(target_lang)
        effective_request = request.model_copy(
            update={
                "user_instruction": (
                    f"{request.user_instruction}\n"
                    f"[Important: Write theme, spot_description, meal_notes, and daily_note in {lang_name} ({target_lang}).]"
                )
            }
        )
    else:
        effective_request = request

    target_day = updated_itinerary.days[0] if updated_itinerary.days else None
    if request.edit_scope and request.edit_scope.strip():
        scope = request.edit_scope.strip().lower()
        if not scope.startswith("day_"):
            raise ValueError(f"Unsupported edit_scope '{request.edit_scope}'. Expected format 'day_<number>'.")
        try:
            target_day_index = int(scope.split("_", 1)[1])
        except ValueError as exc:
            raise ValueError(f"Invalid edit_scope '{request.edit_scope}'. Expected format 'day_<number>'.") from exc

        matched_day = next(
            (day for day in updated_itinerary.days if day.day_index == target_day_index),
            None,
        )
        if matched_day is None:
            raise ValueError(f"Target day '{request.edit_scope}' was not found in the itinerary.")
        target_day = matched_day

    if target_day is not None:
        day_edit_draft = (
            generate_day_edit_draft(effective_request, target_day, tracker=tracker)
            if tracker is not None
            else generate_day_edit_draft(effective_request, target_day)
        )
        if day_edit_draft is not None:
            target_day.theme = day_edit_draft.theme
            if target_day.spots:
                previous_spot_name = target_day.spots[0].name
                previous_spot_cost = target_day.spots[0].estimated_cost
                target_day.spots[0].name = day_edit_draft.spot_name
                target_day.spots[0].description = day_edit_draft.spot_description
                if getattr(day_edit_draft, "spot_estimated_cost", None) is not None:
                    target_day.spots[0].estimated_cost = round(day_edit_draft.spot_estimated_cost, 2)
                elif day_edit_draft.spot_name == previous_spot_name:
                    target_day.spots[0].estimated_cost = previous_spot_cost
                else:
                    target_day.spots[0].estimated_cost = _estimate_ticket_cost_per_person(
                        day_edit_draft.spot_name,
                        day_edit_draft.spot_description,
                    )
                _clear_spot_geo_fields(target_day.spots[0])
            if target_day.meals:
                target_day.meals[0].name = day_edit_draft.meal_name
                target_day.meals[0].notes = day_edit_draft.meal_notes
                if getattr(day_edit_draft, "meal_estimated_cost", None) is not None:
                    target_day.meals[0].estimated_cost = round(day_edit_draft.meal_estimated_cost, 2)
            if target_day.transport:
                if getattr(day_edit_draft, "transport_mode", None):
                    mode = day_edit_draft.transport_mode.strip().lower()
                    target_day.transport[0].mode = mode
                    target_day.transport[0].duration = _default_duration_for_mode(mode)
                if getattr(day_edit_draft, "transport_estimated_cost", None) is not None:
                    target_day.transport[0].estimated_cost = round(day_edit_draft.transport_estimated_cost, 2)
                if target_day.spots:
                    target_day.transport[0].to_place = target_day.spots[0].name
                    target_day.transport[0].distance_km = None
                    target_day.transport[0].estimated_minutes = None

            if target_day.notes:
                target_day.notes[-1] = day_edit_draft.daily_note
            else:
                target_day.notes.append(day_edit_draft.daily_note)
        else:
            inst_l = (request.user_instruction or "").lower()
            if any(k in inst_l for k in ("relax", "relaxed", "leisure", "easier")):
                target_day.theme = f"{target_day.theme} (adjusted to be more relaxed)"
                target_day.notes.append("Pace adjusted to be more relaxed per user request.")

            if (
                any(
                    k in inst_l
                    for k in (
                        "no arrangement",
                        "no arrangements",
                        "no attraction",
                        "no attractions",
                        "no plan",
                        "free activity",
                        "free time",
                        "fewer fixed",
                    )
                )
                or (("don't schedule" in inst_l or "do not schedule" in inst_l) and "attraction" in inst_l)
            ) and target_day.spots:
                target_day.spots[0].name = "Free activity / Flexible schedule"
                target_day.spots[0].description = "Per user request, reduced fixed attractions and preserved more free time."
                target_day.spots[0].estimated_cost = 0.0
                _clear_spot_geo_fields(target_day.spots[0])

    updated_itinerary.source_notes.append(
        f"Itinerary updated per user edit instruction: {request.user_instruction}"
    )
    updated_itinerary.tips = _clean_user_tips(
        updated_itinerary.tips,
        updated_itinerary.destination,
    )
    updated_itinerary.tips.append(
        "Updated target dates per your edits; please reconfirm transportation, weather, and attraction opening times before departure."
    )

    return _maybe_enrich_itinerary_with_map_data(
        updated_itinerary,
        city=None if len(updated_itinerary.destinations) > 1 else updated_itinerary.destination,
    )