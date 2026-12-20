from __future__ import annotations

from datetime import date as DateType, timedelta
import math
import re
import unicodedata
from uuid import uuid4

from app.agents.tools.places_tool import find_indoor_alternatives
from app.agents.travel_agent import (
    AgentPlannerDraft,
    EventCallback,
    generate_structured_weather_swaps,
    run_travel_planner_agent,
)
from app.agents.trip_planner_agent import (
    PlannerDraft,
    collect_trip_context,
    generate_day_edit_draft,
    generate_planner_draft,
)
from app.core.config import (
    ENABLE_FREE_MAP_ENRICHMENT,
    ENABLE_FREE_MEDIA_AND_PIN_ENRICHMENT,
    ENABLE_GOOGLE_MAPS_ENRICHMENT,
    LLM_MODEL,
)
from app.core.i18n import get_language_name, resolve_language
from app.schemas.trip import (
    ApplyWeatherSwapsRequest,
    BudgetBreakdown,
    DayPlan,
    HotelItem,
    IndoorStopCandidate,
    Itinerary,
    MealItem,
    SpotItem,
    TransportItem,
    TravelLeg,
    TripEditRequest,
    TripRequest,
    WeatherReplanRequest,
    WeatherReplanResponse,
    WeatherSwapSuggestion,
)
from app.services.intercity_service import haversine_km
from app.services.itinerary_enrichment import (
    TECHNICAL_TIP_PHRASES,
    apply_route_based_transport_costs as _apply_route_based_transport_costs,
    build_demo_spot_names as _build_demo_spot_names,
    build_hotel_weights as _build_hotel_weights,
    build_intercity_legs as _build_intercity_legs,
    build_meal_weights as _build_meal_weights,
    build_transport_weights as _build_transport_weights,
    clean_user_tips as _clean_user_tips,
    default_duration_for_mode as _default_duration_for_mode,
    estimate_ticket_cost_per_person as _estimate_ticket_cost_per_person,
    expand_fallback_day_cities as _expand_fallback_day_cities,
    maybe_enrich_itinerary_with_map_data,
    prorate_amounts as _prorate_amounts,
    refresh_budget_breakdown as _refresh_budget_breakdown,
    sanitize_itinerary_coordinates as _sanitize_itinerary_coordinates,
    stable_bucket as _stable_bucket,
)
from app.services.memory_service import (
    extract_and_save_memories_from_trip,
    retrieve_relevant_memories,
)
from app.services.observability_service import AgentRunTracker, record_run
from app.services.storage_service import get_itinerary_by_trip_id, save_itinerary
from app.services.weather_service import (
    classify_outdoor_stop,
    evaluate_day_weather_alert,
    get_weather_forecast,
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


def _maybe_enrich_itinerary_with_map_data(
    itinerary: Itinerary,
    city: str | None = None,
    verified_places_by_city: dict | None = None,
) -> Itinerary:
    """Delegate enrichment using module-level flags so test monkeypatches apply."""
    return maybe_enrich_itinerary_with_map_data(
        itinerary,
        city=city,
        verified_places_by_city=verified_places_by_city,
        enable_google_maps=ENABLE_GOOGLE_MAPS_ENRICHMENT,
        enable_free_map=ENABLE_FREE_MAP_ENRICHMENT,
        enable_free_media=ENABLE_FREE_MEDIA_AND_PIN_ENRICHMENT,
    )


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


def _parse_hhmm_minutes(value: str | None) -> int | None:
    if not value:
        return None
    parts = value.strip().split(":", 1)
    if len(parts) != 2 or not (parts[0].isdigit() and parts[1].isdigit()):
        return None
    hours, mins = int(parts[0]), int(parts[1])
    if not (0 <= hours <= 23 and 0 <= mins <= 59):
        return None
    return hours * 60 + mins


def _format_leg_transit_name(leg: TravelLeg) -> str:
    mode_label = (leg.mode or "flight").strip().capitalize()
    code_part = f" {leg.service_number}" if leg.service_number else ""
    route_part = (
        f"{leg.departure_hub} → {leg.arrival_hub}"
        if leg.departure_hub and leg.arrival_hub
        else f"{leg.from_city} → {leg.to_city}"
    )
    offset_part = f" (+{leg.arrival_day_offset})" if leg.arrival_day_offset > 0 else ""
    return f"{mode_label}{code_part}: {route_part}{offset_part}"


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

    intercity_legs = _build_intercity_legs(
        request,
        llm_draft,
        day_count,
        travelers,
        fallback_day_cities=fallback_day_cities,
    )
    intercity_sum = round(sum(leg.estimated_cost for leg in intercity_legs), 2)

    departing_legs_by_day: dict[int, list[TravelLeg]] = {}
    arriving_legs_by_day: dict[int, list[TravelLeg]] = {}
    for leg in intercity_legs:
        if leg.departure_day is None:
            continue
        departing_legs_by_day.setdefault(leg.departure_day, []).append(leg)
        arrival_day = leg.departure_day + max(int(leg.arrival_day_offset or 0), 0)
        arriving_legs_by_day.setdefault(arrival_day, []).append(leg)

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
                        kind=getattr(s, "kind", None) or "sightseeing",
                        is_estimated=getattr(s, "is_estimated", None),
                        start_time=_normalize_time_str(getattr(s, "start_time", None), default_start),
                        end_time=_normalize_time_str(getattr(s, "end_time", None), default_end),
                        description=(s.description or "").strip(),
                        estimated_cost=round(ticket_pp * travelers, 2),
                        location=day_city,
                    )
                )
        elif llm_day is not None and hasattr(llm_day, "spot_name"):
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
            day_dep_legs = departing_legs_by_day.get(day_number, [])
            day_arr_legs = [
                leg for leg in arriving_legs_by_day.get(day_number, []) if leg.arrival_day_offset > 0
            ]
            if day_dep_legs:
                leg0 = day_dep_legs[0]
                day_spots.append(
                    SpotItem(
                        name=_format_leg_transit_name(leg0),
                        kind="transit",
                        is_estimated=leg0.is_estimated,
                        start_time=leg0.departure_time or "19:00" if leg0.arrival_day_offset > 0 else "09:30",
                        end_time=leg0.arrival_time or ("01:00" if leg0.arrival_day_offset > 0 else "12:00"),
                        description=leg0.notes or f"Inter-city {leg0.mode} transfer from {leg0.from_city} to {leg0.to_city}.",
                        estimated_cost=0.0,
                        location=leg0.from_city,
                    )
                )
            elif day_arr_legs:
                arr_leg = day_arr_legs[0]
                arr_hub = arr_leg.arrival_hub or f"{day_city} {'Airport' if arr_leg.mode == 'flight' else 'Station'}"
                day_spots.extend(
                    [
                        SpotItem(
                            name=f"{arr_hub} → {day_city} Hotel Transfer",
                            kind="transit",
                            is_estimated=arr_leg.is_estimated,
                            start_time=arr_leg.arrival_time or "01:00",
                            end_time="02:15",
                            description="Clear arrivals and transfer directly to hotel.",
                            estimated_cost=0.0,
                            location=day_city,
                        ),
                        SpotItem(
                            name="Hotel Check-in & Overnight Rest",
                            kind="rest",
                            start_time="02:15",
                            end_time="09:30",
                            description="Check in cleanly and rest before daytime exploration.",
                            estimated_cost=0.0,
                            location=day_city,
                        ),
                    ]
                )

            has_overnight_departure = any(l.arrival_day_offset > 0 for l in day_dep_legs)
            if not has_overnight_departure:
                fb_name = (
                    f"{day_city} recommended attractions {day_number}"
                    if len(stop_cities) > 1
                    else fallback_spot_names[index]
                )
                day_spots.extend(
                    [
                        SpotItem(
                            name=fb_name,
                            start_time="13:30" if day_dep_legs else "10:00",
                            end_time="16:00" if day_dep_legs else "12:30",
                            description="Morning historic exploration tailored to local guides and weather.",
                            estimated_cost=round(_estimate_ticket_cost_per_person(fb_name) * travelers, 2),
                            location=day_city,
                        ),
                        SpotItem(
                            name=f"{day_city} Evening Promenade & Sunset Viewpoint",
                            start_time="16:30",
                            end_time="18:30",
                            description="Relaxed afternoon stroll and golden-hour views before dinner.",
                            estimated_cost=0.0,
                            location=day_city,
                        ),
                    ]
                )

        llm_meals = getattr(llm_day, "meals", None) if llm_day is not None else None
        resolved_meals: list[MealItem] = []
        missing_meal_cost_indices: list[int] = []
        has_any_llm_meal_cost = False
        is_explicit_empty_transit_meals = (
            llm_day is not None
            and isinstance(llm_meals, list)
            and len(llm_meals) == 0
            and day_number in departing_legs_by_day
        )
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
        elif is_explicit_empty_transit_meals:
            resolved_meals = []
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
        day_num = int(raw_day["day_index"])
        day_dep_legs = departing_legs_by_day.get(day_num, [])
        is_overnight_plane_sleep_day = (
            any(
                leg.arrival_day_offset >= 1
                and (_parse_hhmm_minutes(leg.arrival_time) is None or (_parse_hhmm_minutes(leg.arrival_time) or 0) >= 300)
                for leg in day_dep_legs
            )
            and raw_day["hotel_name"] is None
            and (raw_day["llm_hotel_cost"] is None or float(raw_day["llm_hotel_cost"]) <= 0)
        )
        hotel_item: HotelItem | None = None
        hotel_name_for_transport = f"{day_city} downtown"
        if not is_return_departure_day and not is_overnight_plane_sleep_day:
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

        first_sight_spot = next((s for s in day_spots if getattr(s, "kind", "sightseeing") == "sightseeing"), None)
        first_spot_name = first_sight_spot.name if first_sight_spot else (day_spots[0].name if day_spots else day_city)

        arriving_for_day = [
            leg
            for leg in arriving_legs_by_day.get(day_num, [])
            if leg.to_city.strip().lower() == day_city.strip().lower()
        ]
        if arriving_for_day:
            arr_leg = arriving_for_day[0]
            hub_suffix = "Airport" if arr_leg.mode == "flight" else "Station"
            from_place_val = arr_leg.arrival_hub or f"{day_city} {hub_suffix}"
            to_place_val = hotel_name_for_transport
        elif is_return_departure_day and day_dep_legs:
            dep_leg = day_dep_legs[0]
            hub_suffix = "Airport" if dep_leg.mode == "flight" else "Station"
            from_place_val = hotel_name_for_transport
            to_place_val = dep_leg.departure_hub or f"{day_city} {hub_suffix}"
        else:
            from_place_val = hotel_name_for_transport
            to_place_val = first_spot_name

        day_plan = DayPlan(
            day_index=day_num,
            date=raw_day["date"],
            city=day_city,
            theme=str(raw_day["theme"]),
            spots=day_spots,
            meals=day_meals,
            hotel=hotel_item,
            transport=[
                TransportItem(
                    mode=transport_mode,
                    from_place=from_place_val,
                    to_place=to_place_val,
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
    """Agent endpoint service: worldwide 5-tool + Critic agent with Guest/Member memory."""
    day_count = max((request.end_date - request.start_date).days + 1, 1)
    owns_tracker = tracker is None
    active_tracker = tracker or AgentRunTracker(
        endpoint="agent_generate",
        model=LLM_MODEL,
        destination=request.destination,
    )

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


def _resolve_itinerary_for_trip(
    trip_id: str,
    current_itinerary: Itinerary | None,
    owner_user_id: str | None,
) -> tuple[Itinerary, bool]:
    existing = get_itinerary_by_trip_id(trip_id)
    if existing is not None and owner_user_id is not None and existing.user_id is not None:
        if existing.user_id != owner_user_id:
            raise PermissionError("Authenticated user cannot modify another user's trip.")

    if current_itinerary is not None:
        resolved = current_itinerary.model_copy(deep=True)
        resolved.trip_id = trip_id
        return resolved, existing is not None

    if existing is None:
        raise LookupError("Trip not found.")
    return existing.itinerary.model_copy(deep=True), True


def _find_anchor_coords(
    day: DayPlan,
    stop_index: int,
) -> tuple[float | None, float | None]:
    if stop_index > 0:
        prev_spot = day.spots[stop_index - 1]
        if prev_spot.latitude is not None and prev_spot.longitude is not None:
            return prev_spot.latitude, prev_spot.longitude
    if stop_index + 1 < len(day.spots):
        next_spot = day.spots[stop_index + 1]
        if next_spot.latitude is not None and next_spot.longitude is not None:
            return next_spot.latitude, next_spot.longitude
    if day.hotel is not None and day.hotel.latitude is not None and day.hotel.longitude is not None:
        return day.hotel.latitude, day.hotel.longitude
    return None, None


def _estimate_transit_minutes_to_neighbor(
    day: DayPlan,
    stop_index: int,
    cand_lat: float | None,
    cand_lng: float | None,
) -> int | None:
    anchor_lat, anchor_lng = _find_anchor_coords(day, stop_index)
    if None in (anchor_lat, anchor_lng, cand_lat, cand_lng):
        return None
    distance_km = haversine_km(anchor_lat, anchor_lng, cand_lat, cand_lng)
    if distance_km <= 1.2:
        return max(3, int(round((distance_km / 4.5) * 60)))
    return max(5, int(round((distance_km / 18.0) * 60)))


def _resolve_replan_weather_summary(
    request: WeatherReplanRequest,
    day: DayPlan,
    day_city: str,
) -> str:
    if request.weather_summary and request.weather_summary.strip():
        return request.weather_summary.strip()
    if request.alert_type == "rain" and request.precip_prob is not None:
        return f"Rain expected ({request.precip_prob}%)"
    if request.alert_type is not None:
        return f"{request.alert_type.replace('_', ' ').title()} expected"
    if day.date is not None:
        try:
            forecast = get_weather_forecast(day_city)
            date_key = day.date.isoformat()
            matched = next((item for item in forecast.get("days", []) if item.get("date") == date_key), None)
            if matched is not None:
                _, _, _, _, summary = evaluate_day_weather_alert(matched)
                if summary:
                    return summary
        except Exception:
            pass
    return "Rain expected"


def _build_deterministic_weather_swaps(
    day: DayPlan,
    day_city: str,
    outdoor_stops: list[tuple[int, SpotItem, str]],
    indoor_candidates: list[dict[str, object]],
    weather_summary: str,
) -> list[WeatherSwapSuggestion]:
    remaining = list(indoor_candidates)
    swaps: list[WeatherSwapSuggestion] = []

    for stop_index, spot, outdoor_reason in outdoor_stops:
        anchor_lat, anchor_lng = _find_anchor_coords(day, stop_index)
        if remaining:
            if anchor_lat is not None and anchor_lng is not None:
                remaining.sort(
                    key=lambda item: haversine_km(
                        anchor_lat,
                        anchor_lng,
                        float(item["latitude"]),
                        float(item["longitude"]),
                    )
                    if item.get("latitude") is not None and item.get("longitude") is not None
                    else float("inf")
                )
            chosen = remaining.pop(0)
            cand_name = str(chosen.get("name") or "").strip()
            cand_category = str(chosen.get("type") or "indoor_venue").strip() or "indoor_venue"
            cand_lat = float(chosen["latitude"]) if chosen.get("latitude") is not None else None
            cand_lng = float(chosen["longitude"]) if chosen.get("longitude") is not None else None
            cand_address = str(chosen.get("address")) if chosen.get("address") else None
            cand_poi_id = str(chosen.get("poi_id")) if chosen.get("poi_id") else None
        else:
            cand_name = f"{day_city} Indoor Museum & Cafe Alternative"
            cand_category = "museum"
            cand_lat = None
            cand_lng = None
            cand_address = None
            cand_poi_id = None

        transit_minutes = _estimate_transit_minutes_to_neighbor(day, stop_index, cand_lat, cand_lng)
        suggested = IndoorStopCandidate(
            name=cand_name,
            category=cand_category,
            address=cand_address,
            latitude=cand_lat,
            longitude=cand_lng,
            poi_id=cand_poi_id,
            estimated_duration_minutes=90,
            estimated_cost=_estimate_ticket_cost_per_person(cand_name, cand_category),
            description=f"Sheltered indoor {cand_category.replace('_', ' ')} option in {day_city} for inclement weather.",
        )
        swaps.append(
            WeatherSwapSuggestion(
                swap_id=f"swap_d{day.day_index}_s{stop_index}",
                day_index=day.day_index,
                stop_index=stop_index,
                original_stop_name=spot.name,
                suggested_stop=suggested,
                reason=f"Replaces {outdoor_reason.replace('_', ' ')} during {weather_summary.lower()}.",
                updated_transit_minutes=transit_minutes,
            )
        )

    return swaps


def _normalize_and_validate_swaps(
    raw_swaps: list[WeatherSwapSuggestion],
    day: DayPlan,
    allowed_indices: set[int],
    indoor_candidates: list[dict[str, object]],
) -> list[WeatherSwapSuggestion]:
    candidates_by_name = {
        str(item.get("name") or "").strip().lower(): item
        for item in indoor_candidates
        if item.get("name")
    }
    used_indices: set[int] = set()
    validated: list[WeatherSwapSuggestion] = []

    for swap in raw_swaps:
        if swap.stop_index not in allowed_indices or swap.stop_index in used_indices:
            continue
        used_indices.add(swap.stop_index)
        spot = day.spots[swap.stop_index]
        matched = candidates_by_name.get(swap.suggested_stop.name.strip().lower())
        suggested = swap.suggested_stop
        if matched is not None:
            suggested = suggested.model_copy(
                update={
                    "address": suggested.address or matched.get("address"),
                    "latitude": suggested.latitude if suggested.latitude is not None else matched.get("latitude"),
                    "longitude": suggested.longitude if suggested.longitude is not None else matched.get("longitude"),
                    "poi_id": suggested.poi_id or matched.get("poi_id"),
                }
            )
        transit_minutes = swap.updated_transit_minutes
        if transit_minutes is None:
            transit_minutes = _estimate_transit_minutes_to_neighbor(
                day,
                swap.stop_index,
                suggested.latitude,
                suggested.longitude,
            )
        validated.append(
            WeatherSwapSuggestion(
                swap_id=swap.swap_id.strip() if swap.swap_id and swap.swap_id.strip() else f"swap_d{day.day_index}_s{swap.stop_index}",
                day_index=day.day_index,
                stop_index=swap.stop_index,
                original_stop_name=spot.name,
                suggested_stop=suggested,
                reason=swap.reason,
                updated_transit_minutes=transit_minutes,
            )
        )

    return validated


def replan_day_for_weather(
    trip_id: str,
    request: WeatherReplanRequest,
    owner_user_id: str | None,
) -> WeatherReplanResponse:
    itinerary, _ = _resolve_itinerary_for_trip(
        trip_id=trip_id,
        current_itinerary=request.current_itinerary,
        owner_user_id=owner_user_id,
    )
    target_day = next((day for day in itinerary.days if day.day_index == request.day_index), None)
    if target_day is None:
        raise LookupError(f"Day {request.day_index} not found in itinerary.")

    outdoor_stops: list[tuple[int, SpotItem, str]] = []
    for stop_index, spot in enumerate(target_day.spots):
        reason = classify_outdoor_stop(spot)
        if reason is not None:
            outdoor_stops.append((stop_index, spot, reason))

    day_city = (target_day.city or itinerary.destination.split("→")[0]).strip()
    weather_summary = _resolve_replan_weather_summary(request, target_day, day_city)

    if not outdoor_stops:
        return WeatherReplanResponse(
            trip_id=trip_id,
            day_index=request.day_index,
            weather_summary=weather_summary,
            alert_type=request.alert_type,
            swaps=[],
        )

    exclude_names = {spot.name.strip().lower() for spot in target_day.spots}
    indoor_candidates = find_indoor_alternatives(day_city, exclude_names=exclude_names, limit=5)

    full_day_stops = [
        {
            "stop_index": idx,
            "name": spot.name,
            "start_time": spot.start_time,
            "end_time": spot.end_time,
            "kind": spot.kind,
            "latitude": spot.latitude,
            "longitude": spot.longitude,
        }
        for idx, spot in enumerate(target_day.spots)
    ]
    outdoor_payload = [
        {
            "stop_index": idx,
            "name": spot.name,
            "reason": reason,
            "start_time": spot.start_time,
            "end_time": spot.end_time,
        }
        for idx, spot, reason in outdoor_stops
    ]

    target_lang = resolve_language(request.language, itinerary.language)
    raw_llm_swaps = generate_structured_weather_swaps(
        city=day_city,
        day_index=request.day_index,
        weather_summary=weather_summary,
        full_day_stops=full_day_stops,
        outdoor_stops=outdoor_payload,
        indoor_candidates=indoor_candidates,
        language=target_lang,
    )
    allowed_indices = {idx for idx, _, _ in outdoor_stops}
    swaps = (
        _normalize_and_validate_swaps(raw_llm_swaps, target_day, allowed_indices, indoor_candidates)
        if raw_llm_swaps
        else []
    )
    if not swaps:
        swaps = _build_deterministic_weather_swaps(
            day=target_day,
            day_city=day_city,
            outdoor_stops=outdoor_stops,
            indoor_candidates=indoor_candidates,
            weather_summary=weather_summary,
        )

    return WeatherReplanResponse(
        trip_id=trip_id,
        day_index=request.day_index,
        weather_summary=weather_summary,
        alert_type=request.alert_type,
        swaps=swaps,
    )


def apply_weather_swaps(
    trip_id: str,
    request: ApplyWeatherSwapsRequest,
    owner_user_id: str | None,
) -> Itinerary:
    itinerary, exists_in_db = _resolve_itinerary_for_trip(
        trip_id=trip_id,
        current_itinerary=request.current_itinerary,
        owner_user_id=owner_user_id,
    )
    target_day = next((day for day in itinerary.days if day.day_index == request.day_index), None)
    if target_day is None:
        raise LookupError(f"Day {request.day_index} not found in itinerary.")

    applied_labels: list[str] = []
    for swap in request.swaps:
        if swap.stop_index < 0 or swap.stop_index >= len(target_day.spots):
            raise ValueError(f"Invalid stop_index {swap.stop_index} for Day {request.day_index}.")
        spot = target_day.spots[swap.stop_index]
        if spot.kind != "sightseeing":
            raise ValueError(f"Stop {swap.stop_index} on Day {request.day_index} cannot be replaced (kind={spot.kind}).")

        previous_name = spot.name
        suggested = swap.suggested_stop
        spot.name = suggested.name
        spot.description = suggested.description
        spot.address = suggested.address
        spot.latitude = suggested.latitude
        spot.longitude = suggested.longitude
        spot.poi_id = suggested.poi_id
        spot.image_url = None
        spot.estimated_cost = (
            round(float(suggested.estimated_cost), 2)
            if suggested.estimated_cost is not None
            else _estimate_ticket_cost_per_person(suggested.name, suggested.description)
        )

        if swap.stop_index == 0 and target_day.transport:
            target_day.transport[0].to_place = spot.name
            target_day.transport[0].distance_km = None
            target_day.transport[0].estimated_minutes = swap.updated_transit_minutes

        applied_labels.append(f"{previous_name} → {suggested.name}")

    if applied_labels:
        summary_text = "; ".join(applied_labels)
        target_day.notes.append(f"Weather swaps applied: {summary_text}.")
        itinerary.source_notes.append(f"Weather swaps applied on Day {request.day_index}: {summary_text}")

    updated = _maybe_enrich_itinerary_with_map_data(
        itinerary,
        city=None if len(itinerary.destinations) > 1 else itinerary.destination,
    )
    if request.persist and exists_in_db:
        save_itinerary(updated, user_id=owner_user_id)
    return updated
