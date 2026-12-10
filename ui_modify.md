##DISCUSSION
 the itenerary is too small, the map doesn't have to be always there, do you have some better ideas about this? and why the meals part are half size of others? also Pont de Bir Hakeim (10:00 – 12:00), why everyday the is the same, from 10:00 – 12:00, and the viewspot everyday is only one? so the trip plan is visiting one viewspot everyday? is it supposed to be like this/?
Every single thing you noticed in that screenshot is a real bug or layout issue—and all of them have very clear root causes and clean fixes.
1. Why Is Every Day Only 1 Spot at 10:00 – 12:00? (No, It Shouldn't Be!)

That’s a leftover from the very first MVP version of trip_planner_agent.py and trip_service.py:

    PlannerDayDraft only asked the LLM for one spot_name and one meal_name per day.

    Worse, trip_service.py hardcoded start_time="10:00", end_time="12:00", and meal_type="lunch" on every single day—which caused the funny contradiction in your screenshot: "Pont de Bir Hakeim (10:00 – 12:00): Catch golden winter sunset views..." (sunset at 10 AM!).

How it should work (and the good news):
Your DayPlan schema (app/schemas/trip.py) already uses lists (spots: list[SpotItem] and meals: list[MealItem]), and your frontend + PDF/Markdown exporter already loop over them!

    We should upgrade AgentDayDraft in travel_agent.py + _assemble_itinerary_from_draft in trip_service.py so every day gets:

        2 to 4 spots per day scaled to the user's pace (relaxed: 2 spots, moderate: 3 spots, compact: 3–4 spots), each with its own realistic start_time and end_time chosen by the LLM (e.g., 10:30–12:30 Louvre

                
        →
        →

              

        16:00–17:30 Pont de Bir-Hakeim for actual winter sunset!).

        2 meals per day (e.g., Lunch + Dinner, or Café/Breakfast + Dinner) with real meal_type values instead of hardcoded "lunch".

        100% backward-compatible with your existing Itinerary JSON contract!

2. Why Is the Meals Card Half-Width?

Your frontend renders day.meals inside a 2-column CSS grid (grid-template-columns: repeat(2, 1fr) or grid-cols-2) expecting 2 meals side by side (Lunch on the left, Dinner on the right). Because the backend currently only sends 1 meal, column 1 is filled and column 2 is empty white space.

Two-part fix:

    Once the backend generates Lunch + Dinner (2 meals/day), both halves fill up cleanly side-by-side!

    On the frontend, switch that container to grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)) so even if a departure/arrival day only has 1 meal, it stretches neatly to full width instead of looking half-empty.

3. Better Layout Ideas (Fixing the Cramped Itinerary & Always-On Map)

Right now, the sticky right-hand Map steals ~45% of the screen permanently, squeezing the Daily Itinerary into a narrow column where everything stacks tall.

Here are two much cleaner layouts (Option A is what apps like Airbnb, Wanderlog, and Mindtrip do best):
Option A (Recommended): Full-Width Itinerary + On-Demand Map Drawer (or Modal)

    Daily Itinerary gets 100% of the content width—plenty of room to breathe!

    Map is hidden by default and opens only when the user wants it:

        Put a crisp 🗺 View Route Map button next to Expand All at the top of Daily Itinerary (and keep Focus Map on each Day header).

        Clicking either button smoothly slides open a wide Map Drawer (or centered large modal) zoomed directly to the full route or that specific day's pins, with a simple ✕ Close button.

    Bonus — Horizontal Spot Cards (Much Prettier at Full Width!):

        With full width, each spot becomes a sleek 2-column horizontal card:

            Left (220px): The gorgeous photo (like Pont de Bir-Hakeim!).

            Right (flex: 1): Time badge (16:00 – 17:30), Spot Name, Ticket Price, shortened clean Address, Description, and Google Maps ↗ link.

        Cuts vertical scrolling nearly in half and looks way more like a polished travel app!

Option B: View Switcher (📅 Timeline | 🗺 Map View)

    Two clean tabs right at the top of the Daily Itinerary card:

        📅 Schedule (default): 100% full-width day-by-day timeline.

        🗺 Map: Full-width spacious map (so multi-city flight arcs like Warsaw → Miami → LA actually look great!) with a compact day strip on the side.

Two Extra Small Visual Bugs Spotted in Your Screenshot

    Duplicate/verbose Nominatim addresses: Notice "Address: Pont de Bir-Hakeim, Pont de Bir-Hakeim, Quartier de la Muette, 16th Arrondissement, Paris, Île-de-France, Metropolitan France, 75016, France". Trimming duplicate first tokens & verbose regions (keeping e.g. "16th Arrondissement, 75016 Paris, France") will make every card much cleaner.

    Dashed blue "Flight Arc" line inside Paris: On the map, the legend says dashed blue = Flight Arc, yet it's drawing dashed blue lines between Day 3 and Day 5 inside Paris. Intra-city day routes should use a solid/subtle walking/transit color, reserving dashed blue arcs strictly for intercity_legs with mode === "flight".

Want to Fix Both Now?

I'd suggest we do this in 2 quick steps:

    Backend first: Upgrade travel_agent.py + trip_service.py so every day generates 2–4 spots with real start_time/end_time (matching sunset/weather/arrival times!) and 2 meals (Lunch + Dinner), plus cleaner formatted addresses.

    Frontend second: Switch the Result Page to 100% full-width itinerary + horizontal spot cards + On-Demand Map Drawer (or Schedule | Map tabs) and responsive auto-fit meal cards.
 letting the AI judge the number of spots per day dynamically is actually much better than hardcoding a fixed count!
Why AI Judgment Beats Fixed Rules

A rigid rule like "always 3 spots per day" breaks down in real travel:

    Arrival / Departure / Transit Days: Landing in Miami after an 11.5-hour flight from Warsaw (or taking a 5-hour train to Vienna) should only have 1–2 light spots—even if the user picked a moderate or compact pace.

    Big vs. Quick Attractions: The Louvre or Vizcaya Museum takes 3–4 hours (so 2 spots is already a full day), while Pont de Bir-Hakeim + Eiffel Tower viewpoint + Seine stroll are quick stops that naturally fit 3–4 spots.

    Weather & Winter Daylight: On a snowy December day in Krakow or rainy day in Paris (sunset around 4:00–4:45 PM), 2 well-timed spots + a warm café beats forcing 4 rushed outdoor stops in the dark.

    User Notes: "Don't wake up early + want sunset" naturally leads to a 10:30 AM spot and a 4:00 PM sunset spot (2 spots), rather than an artificial 8:30 AM start.

Best Practice: "Guided Autonomy" (Let AI Decide, Keep Guardrails)

If you give an LLM zero guidance, fast models (like Flash Lite) sometimes get lazy and still output just 1 spot/day to save tokens—or occasionally cram 6 spots into one day. The sweet spot is 3 lightweight layers:

    Schema Safety Bounds (AgentDayDraft):

        spots: list[AgentSpotDraft] (min_length=1, max_length=5) — each with its own name, start_time, end_time, description, ticket_cost_per_person.

        meals: list[AgentMealDraft] (min_length=1, max_length=3) — each with its own name, meal_type (breakfast / lunch / dinner / cafe), notes, cost_per_person.

    Context-Driven Prompt (Instead of Rigid Counts):

        Instruct the agent: "Decide the ideal number of spots and meals for each individual day based on whether it is a full exploration day vs. a transit/arrival/departure day, the user's pace (relaxed/moderate/compact), attraction duration, weather, and daylight/sunset times. Every full exploration day should feel genuinely complete (usually 2–4 spots and 2 meals: lunch + dinner), while transit/arrival days stay lighter (1–2 spots). Assign realistic, chronological start_time and end_time to every spot."

    Your Existing Siloed Critic Verifies It:

        Your Critic in travel_agent.py already reviews pacing—it will automatically flag if a full day only has 1 tiny 2-hour spot, if a sunset spot is scheduled at 10:00 AM, or if a heavy flight arrival day is overcrowded!



###Implementation:
Here are both the Backend fixes (AI-judged morning-to-night multi-spot & multi-meal schedules with real start_time/end_time + clean Nominatim addresses) and the Frontend UI upgrades (100% full-width itinerary, horizontal spot cards, responsive meals grid, on-demand Map Drawer, and per-day flight arc filtering).
Part 1: Backend Upgrades
1. Clean Up Verbose Nominatim Addresses (app/agents/tools/places_tool.py)

Replaces raw strings like "Pont de Bir-Hakeim, Pont de Bir-Hakeim, Quartier de la Muette, 16th Arrondissement, Paris, Île-de-France, Metropolitan France, 75016, France" with crisp addresses like "16th Arrondissement, 75016 Paris, France".

Add these two helpers to app/agents/tools/places_tool.py and use _format_nominatim_address(item, name) inside _search_nominatim_places:
Python

_VERBOSE_ADDRESS_NOISE = {
    "metropolitan france",
    "france métropolitaine",
}


def clean_verbose_address(raw_address: str | None, venue_name: str | None = None) -> str | None:
    """Remove duplicated leading venue names and verbose regional suffixes from map addresses."""
    if not raw_address:
        return None

    parts = [p.strip() for p in raw_address.split(",") if p.strip()]
    venue_l = (venue_name or "").strip().lower()
    cleaned: list[str] = []
    seen_lower: set[str] = set()

    for part in parts:
        part_l = part.lower()
        if part_l in _VERBOSE_ADDRESS_NOISE:
            continue
        if part_l in seen_lower:
            continue
        if not cleaned and venue_l and part_l == venue_l:
            seen_lower.add(part_l)
            continue
        cleaned.append(part)
        seen_lower.add(part_l)

    return ", ".join(cleaned[:5]) if cleaned else raw_address.strip()


def _format_nominatim_address(item: dict[str, Any], venue_name: str) -> str | None:
    """Build a concise, human-friendly address from Nominatim's structured `address` object."""
    addr = item.get("address")
    if isinstance(addr, dict) and addr:
        street = " ".join(
            p for p in [addr.get("house_number"), addr.get("road") or addr.get("pedestrian") or addr.get("footway")] if p
        ).strip()
        district = (
            addr.get("city_district")
            or addr.get("suburb")
            or addr.get("neighbourhood")
            or addr.get("quarter")
        )
        city = addr.get("city") or addr.get("town") or addr.get("village") or addr.get("municipality")
        postcode = addr.get("postcode")
        city_line = f"{postcode} {city}".strip() if (postcode and city) else (city or postcode)
        country = addr.get("country")

        segments = [seg for seg in [street, district, city_line, country] if seg]
        deduped: list[str] = []
        seen: set[str] = set()
        for seg in segments:
            if seg.lower() not in seen:
                deduped.append(seg)
                seen.add(seg.lower())
        if deduped:
            return ", ".join(deduped)

    return clean_verbose_address(item.get("display_name"), venue_name=venue_name)

Then inside _search_nominatim_places, replace "address": item.get("display_name") with:
Python

"address": _format_nominatim_address(item, name),

(And in map_service.py / trip_service.py, you can also pass any spot.address or hotel.address through clean_verbose_address(address, name) so cached/existing addresses stay clean!)
2. AI-Judged Morning-to-Night Daily Schedules (app/agents/travel_agent.py)

Upgrades AgentDayDraft to support multiple chronological spots (1..5, AI-judged per day based on pace, transit, attraction size, and daylight/sunset) + multiple meals (1..3, e.g. Lunch + Dinner / Café), while preserving all 5 tools, 7 languages (i18n.py), and Critic verification!

Replace the draft models, _compute_draft_group_cost, and prompt rules in app/agents/travel_agent.py:
Python

class AgentSpotDraft(BaseModel):
    """Single chronological activity/spot in a morning-to-night daily plan."""

    name: str = Field(..., description="Verified name of the attraction, neighborhood walk, museum, or viewpoint")
    start_time: str = Field(
        ...,
        description="Realistic 24-hour start time HH:MM (e.g., '09:30', '14:00', '16:15', '19:30')",
    )
    end_time: str = Field(
        ...,
        description="Realistic 24-hour end time HH:MM chronologically after start_time",
    )
    description: str = Field(
        ...,
        description="Concrete plan of what the traveler will do and see during this time block",
    )
    ticket_cost_per_person: float | None = Field(
        default=None,
        ge=0,
        description="Realistic entry ticket cost in USD per person (0 for free bridges, squares, parks, neighborhoods)",
    )


class AgentMealDraft(BaseModel):
    """Single dining/cafe recommendation for the day."""

    name: str = Field(..., description="Real restaurant, bistro, market, or cafe name")
    meal_type: str = Field(
        ...,
        description="One of: 'breakfast', 'lunch', 'dinner', or 'cafe'",
    )
    notes: str = Field(..., description="Recommended local dishes, atmosphere, and timing fit")
    cost_per_person: float | None = Field(
        default=None,
        ge=0,
        description="Realistic meal cost in USD per person",
    )


class AgentDayDraft(BaseModel):
    """Complete morning-to-night structured plan for one day."""

    day_index: int = Field(..., ge=1)
    city: str | None = Field(
        default=None,
        description="City where this day takes place",
    )
    theme: str = Field(..., description="Short evocative theme for the day")
    spots: list[AgentSpotDraft] = Field(
        ...,
        min_length=1,
        max_length=5,
        description=(
            "Chronological morning-to-night spots/activities. AI dynamically decides the right count per day: "
            "typically 2-4 spots on full exploration days (morning, afternoon, sunset/evening) and 1-2 lighter "
            "spots on flight/train arrival or departure days."
        ),
    )
    meals: list[AgentMealDraft] = Field(
        ...,
        min_length=1,
        max_length=3,
        description=(
            "Realistic daily meals (typically 2 meals: lunch + dinner on full days, or 1-2 meals on arrival/departure days)."
        ),
    )
    hotel_name: str | None = Field(
        default=None,
        description="Recommended real hotel name matching hotel_level (null on final departure day if flying home)",
    )
    hotel_cost_per_night: float | None = Field(
        default=None,
        ge=0,
        description="Realistic nightly room rate in USD (per room)",
    )
    transport_mode: str | None = Field(
        default=None,
        description="Primary local transport mode for the day: 'walking', 'metro', 'tram', 'bus', or 'taxi'",
    )
    transport_cost_per_person: float | None = Field(
        default=None,
        ge=0,
        description="Realistic total daily local transport cost in USD per person (0 for walking)",
    )
    daily_note: str = Field(
        ...,
        description="Brief morning-to-night pacing, weather, and logistics note for the day",
    )

Update _compute_draft_group_cost to sum across all spots and all meals per day:
Python

def _compute_draft_group_cost(draft: AgentPlannerDraft, travelers: int) -> dict[str, float]:
    """Deterministically compute exact group costs across all spots, meals, hotels, and legs."""
    safe_travelers = max(travelers, 1)
    rooms = max(math.ceil(safe_travelers / 2), 1)

    tickets = round(
        sum((spot.ticket_cost_per_person or 0.0) * safe_travelers for d in draft.days for spot in d.spots),
        2,
    )
    meals = round(
        sum((meal.cost_per_person or 0.0) * safe_travelers for d in draft.days for meal in d.meals),
        2,
    )
    hotels = round(sum((d.hotel_cost_per_night or 0.0) * rooms for d in draft.days), 2)
    local_transport = round(sum((d.transport_cost_per_person or 0.0) * safe_travelers for d in draft.days), 2)
    intercity_transport = round(sum((leg.cost_per_person or 0.0) * safe_travelers for leg in draft.intercity_legs), 2)
    total = round(tickets + meals + hotels + local_transport + intercity_transport, 2)

    return {
        "travelers": float(safe_travelers),
        "rooms": float(rooms),
        "tickets": tickets,
        "meals": meals,
        "hotels": hotels,
        "local_transport": local_transport,
        "intercity_transport": intercity_transport,
        "total_transport": round(local_transport + intercity_transport, 2),
        "total": total,
    }

And update Rule 5 of system_prompt, finalization_instruction, and critic_system inside app/agents/travel_agent.py:

    In system_prompt:
    Text

    5. Complete Morning-to-Night Daily Scheduling (AI-Judged Pacing):
       - Do NOT output just 1 landmark at 10:00-12:00! Design a realistic, complete morning-to-night flow for every day.
       - Dynamically judge the right number of spots per day based on context:
         * Full exploration days: typically 2–4 chronological spots covering morning, afternoon, and sunset/evening
           (e.g., relaxed pace or huge museum = 2–3 unhurried spots; moderate/compact pace = 3–4 well-grouped spots).
         * Arrival, departure, or long inter-city transfer days: 1–2 lighter spots timed realistically around flight/train times.
       - Include 2 realistic meals per full day (typically `lunch` + `dinner`, and optional `breakfast` or `cafe`),
         or 1–2 meals on partial arrival/departure days.
       - Assign realistic, non-overlapping, chronological `start_time` and `end_time` (24h `HH:MM`) to every spot:
         * Never schedule a sunset viewpoint at 10:00 AM! Match real seasonal sunset times (e.g., ~16:00–17:30 in winter Europe).
         * Respect user notes (e.g., "don't wake up early" -> start at 10:00 or 10:30, not 08:30).

    In finalization_instruction:
    Text

    1. `days` must have day_index sequentially numbered from 1 to {day_count}, with `city` set on EVERY day.
    2. Each day must contain a complete morning-to-night `spots` list (chronological non-overlapping `start_time`/`end_time`,
       AI-judged 2–4 spots on full days and 1–2 spots on flight/transfer days) and a `meals` list (typically lunch + dinner).
    3. Populate `intercity_legs` with exact `departure_day` (e.g., Day 1 for outbound flight, middle transfer day for city-to-city
       flight/train, Day {day_count} for return flight).

    In critic_system, add this timing & completeness check:
    Text

    - Schedule completeness & timing violation:
      * A full non-transit day that only schedules 1 brief 2-hour spot leaving the rest of the day empty.
      * Chronologically impossible or overlapping times (e.g., scheduling a "sunset view" at 10:00 AM, or 4 major museums in one day).
      * Missing lunch/dinner on a full day, or overcrowding a long-haul flight arrival day.

3. Assemble Multi-Spot & Multi-Meal Days (app/services/trip_service.py)

Updates _assemble_itinerary_from_draft to build all spots (with real LLM start_time/end_time, per-spot ticket costs scaled by travelers, and clean addresses) and all meals (with real meal_type and costs scaled by travelers), while staying 100% compatible with untouched trip_planner_agent.py.

Replace the day-building section inside _assemble_itinerary_from_draft in app/services/trip_service.py:
Python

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

Inside _assemble_itinerary_from_draft(...):
Python

stop_cities = [s.city for s in request.destinations] or [request.destination]
    raw_days: list[dict[str, object]] = []

    for index in range(day_count):
        day_number = index + 1
        current_date = request.start_date + timedelta(days=index)
        llm_day = None
        if llm_draft is not None:
            llm_day = next((item for item in llm_draft.days if item.day_index == day_number), None)

        day_city = (
            (getattr(llm_day, "city", None) or "").strip()
            if llm_day is not None
            else ""
        ) or stop_cities[min(int(index * len(stop_cities) / day_count), len(stop_cities) - 1)]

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

        # Build multi-spot list (supports new AgentDayDraft.spots AND legacy PlannerDayDraft.spot_name)
        day_spots: list[SpotItem] = []
        llm_spots = getattr(llm_day, "spots", None) if llm_day is not None else None
        if llm_spots:
            for s_idx, s in enumerate(llm_spots):
                default_start, default_end = DEFAULT_SPOT_TIME_SLOTS[
                    min(s_idx, len(DEFAULT_SPOT_TIME_SLOTS) - 1)
                ]
                ticket_pp = (
                    float(s.ticket_cost_per_person)
                    if s.ticket_cost_per_person is not None
                    else _estimate_ticket_cost_per_person(s.name, s.description)
                )
                day_spots.append(
                    SpotItem(
                        name=s.name.strip(),
                        start_time=_normalize_time_str(s.start_time, default_start),
                        end_time=_normalize_time_str(s.end_time, default_end),
                        description=s.description.strip(),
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
            # Offline fallback: 2 sensible morning + afternoon spots
            fb_name = fallback_spot_names[index]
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

        # Build multi-meal list (supports new AgentDayDraft.meals AND legacy PlannerDayDraft.meal_name)
        llm_meals = getattr(llm_day, "meals", None) if llm_day is not None else None
        resolved_meals: list[MealItem] = []
        has_llm_meal_cost = False
        if llm_meals:
            for m in llm_meals:
                if m.cost_per_person is not None:
                    has_llm_meal_cost = True
                    m_cost = round(float(m.cost_per_person) * travelers, 2)
                else:
                    m_cost = -1.0  # Sentinel filled by fallback daily proration below
                resolved_meals.append(
                    MealItem(
                        name=m.name.strip(),
                        meal_type=(m.meal_type or "lunch").strip().lower(),
                        estimated_cost=max(m_cost, 0.0),
                        notes=m.notes.strip() if m.notes else None,
                    )
                )
        elif llm_day is not None and hasattr(llm_day, "meal_name"):
            m_pp = getattr(llm_day, "meal_cost_per_person", None)
            has_llm_meal_cost = m_pp is not None
            resolved_meals.append(
                MealItem(
                    name=llm_day.meal_name,
                    meal_type="lunch",
                    estimated_cost=round(float(m_pp) * travelers, 2) if m_pp is not None else 0.0,
                    notes=llm_day.meal_notes,
                )
            )
        else:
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
                "has_llm_meal_cost": has_llm_meal_cost,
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

Then inside the second loop where DayPlan objects are instantiated:

    If not raw_day["has_llm_meal_cost"], split fallback_daily_meals[index] evenly across raw_day["meals"] (using _prorate_amounts(fallback_daily_meals[index], [1.0] * len(day_meals))).

    Check if index == day_count - 1 and request.origin and request.return_to_origin and raw_day["hotel_name"] is None: set hotel = None on the final departure day (no need to pay for a hotel night after flying home!).

    Set spots=raw_day["spots"], meals=day_meals, city=day_city, and to_place=day_spots[0].name on TransportItem.

Part 2: Frontend UI Upgrades (React)

Here are the two drop-in React components fixing every single UI issue you pointed out:

    100% Full-Width Daily Itinerary (map is hidden by default until clicked!)

    Horizontal Spot Cards (photo on left, chronological start_time – end_time, ticket price, shortened address, description, and Google Maps link on right — no gray box when no photo!)

    Responsive Meals Grid (repeat(auto-fit, minmax(260px, 1fr)) — 1 meal stretches full width, 2 meals sit cleanly 50/50, 3 meals sit 3-across!)

    On-Demand Slide-Over Map Drawer + Per-Day Flight Arc Filter:

        Full Route mode: shows all intercity_legs (Warsaw → Miami → LA → Warsaw).

        Specific Day mode (Day 1, Day 3, Last Day): filters intercity_legs.filter(leg => leg.departure_day === selectedDay) — so Day 1 shows ONLY the outbound flight arc, non-flight days show ZERO flight arcs (only solid local lines between that day's spots), Day 3/5 shows ONLY that city-to-city flight/train arc, and the Last Day shows ONLY the return flight arc!

1. src/components/DailyItinerarySection.tsx
Tsx

import React, { useState } from "react";
import { useTranslation } from "react-i18next";

export interface SpotItem {
  name: string;
  start_time?: string | null;
  end_time?: string | null;
  description?: string | null;
  estimated_cost: number;
  location?: string | null;
  image_url?: string | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export interface MealItem {
  name: string;
  meal_type: string;
  estimated_cost: number;
  notes?: string | null;
}

export interface HotelItem {
  name: string;
  level?: string | null;
  estimated_cost: number;
  location?: string | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export interface TravelLeg {
  from_city: string;
  to_city: string;
  mode: string;
  departure_day?: number | null;
  estimated_distance_km?: number | null;
  estimated_duration_hours?: number | null;
  estimated_cost: number;
  from_latitude?: number | null;
  from_longitude?: number | null;
  to_latitude?: number | null;
  to_longitude?: number | null;
  booking_url?: string | null;
  notes?: string | null;
}

export interface DayPlan {
  day_index: number;
  date?: string | null;
  city?: string | null;
  theme?: string | null;
  spots: SpotItem[];
  meals: MealItem[];
  hotel?: HotelItem | null;
  transport: Array<{ mode: string; duration?: string | null; estimated_cost: number }>;
  notes: string[];
}

interface Props {
  days: DayPlan[];
  intercityLegs?: TravelLeg[];
  weatherByDate?: Record<string, { desc: string; high?: string | null; low?: string | null }>;
  onOpenMap: (dayIndex: number | null) => void;
}

const MODE_ICON: Record<string, string> = {
  flight: "✈️",
  train: "🚆",
  car: "🚗",
  vessel: "⛴️",
};

function cleanDisplayAddress(address?: string | null, venueName?: string): string | null {
  if (!address) return null;
  const venueLower = (venueName || "").trim().toLowerCase();
  const seen = new Set<string>();
  const parts = address
    .split(",")
    .map((p) => p.trim())
    .filter((p) => {
      const l = p.toLowerCase();
      if (!l || l === "metropolitan france" || seen.has(l)) return false;
      if (seen.size === 0 && venueLower && l === venueLower) {
        seen.add(l);
        return false;
      }
      seen.add(l);
      return true;
    });
  return parts.slice(0, 4).join(", ");
}

function googleMapsUrl(query: string, city?: string | null): string {
  const full = city && !query.toLowerCase().includes(city.toLowerCase()) ? `${query}, ${city}` : query;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(full)}`;
}

export const DailyItinerarySection: React.FC<Props> = ({
  days,
  intercityLegs = [],
  weatherByDate = {},
  onOpenMap,
}) => {
  const { t } = useTranslation();
  const [expandedDays, setExpandedDays] = useState<Record<number, boolean>>(() =>
    Object.fromEntries(days.map((d) => [d.day_index, true]))
  );

  const allExpanded = days.every((d) => expandedDays[d.day_index] !== false);
  const toggleAll = () => {
    const next = !allExpanded;
    setExpandedDays(Object.fromEntries(days.map((d) => [d.day_index, next])));
  };
  const toggleDay = (idx: number) =>
    setExpandedDays((prev) => ({ ...prev, [idx]: prev[idx] === false }));

  return (
    <section style={{ width: "100%", maxWidth: 1040, margin: "0 auto" }}>
      {/* Header Bar: Full-Width Itinerary + On-Demand Map Trigger */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          marginBottom: 16,
        }}
      >
        <h2 style={{ fontSize: 22, fontWeight: 800, margin: 0 }}>
          📅 {t("result.dailyItinerary")}
        </h2>
        <div style={{ display: "flex", gap: 10 }}>
          <button
            type="button"
            onClick={() => onOpenMap(null)}
            style={{
              padding: "8px 14px",
              borderRadius: 999,
              border: "1px solid #2563eb",
              background: "#eff6ff",
              color: "#1d4ed8",
              fontWeight: 700,
              fontSize: 13,
              cursor: "pointer",
            }}
          >
            🗺️ {t("result.interactiveMap")}
          </button>
          <button
            type="button"
            onClick={toggleAll}
            style={{
              padding: "8px 14px",
              borderRadius: 999,
              border: "1px solid #cbd5e1",
              background: "#fff",
              fontWeight: 600,
              fontSize: 13,
              cursor: "pointer",
            }}
          >
            {allExpanded ? "Collapse All" : "Expand All"}
          </button>
        </div>
      </div>

      {/* Day Cards */}
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {days.map((day) => {
          const isOpen = expandedDays[day.day_index] !== false;
          const dayLegs = intercityLegs.filter((leg) => leg.departure_day === day.day_index);
          const dayTotal =
            day.spots.reduce((s, x) => s + (x.estimated_cost || 0), 0) +
            day.meals.reduce((s, x) => s + (x.estimated_cost || 0), 0) +
            day.transport.reduce((s, x) => s + (x.estimated_cost || 0), 0) +
            (day.hotel?.estimated_cost || 0) +
            dayLegs.reduce((s, x) => s + (x.estimated_cost || 0), 0);
          const weather = day.date ? weatherByDate[day.date] : undefined;

          return (
            <div
              key={day.day_index}
              style={{
                background: "#fff",
                border: "1px solid #e2e8f0",
                borderRadius: 16,
                padding: 20,
                boxShadow: "0 1px 3px rgba(15,23,42,0.04)",
              }}
            >
              {/* Day Header */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 10,
                  cursor: "pointer",
                }}
                onClick={() => toggleDay(day.day_index)}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <span
                    style={{
                      background: "#0f172a",
                      color: "#fff",
                      padding: "4px 12px",
                      borderRadius: 999,
                      fontSize: 12,
                      fontWeight: 700,
                      whiteSpace: "nowrap",
                    }}
                  >
                    Day {day.day_index}
                  </span>
                  {day.city && (
                    <span
                      style={{
                        background: "#e0f2fe",
                        color: "#0369a1",
                        padding: "4px 10px",
                        borderRadius: 999,
                        fontSize: 12,
                        fontWeight: 700,
                      }}
                    >
                      {day.city}
                    </span>
                  )}
                  <strong style={{ fontSize: 17 }}>{day.theme}</strong>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  {weather && (
                    <span
                      style={{
                        background: "#eff6ff",
                        color: "#1d4ed8",
                        padding: "4px 10px",
                        borderRadius: 999,
                        fontSize: 12,
                        fontWeight: 600,
                      }}
                    >
                      🌦 {weather.desc}
                      {weather.high ? ` · ${weather.high}°/${weather.low ?? ""}°` : ""}
                    </span>
                  )}
                  <span
                    style={{
                      background: "#fef3c7",
                      color: "#92400e",
                      padding: "4px 10px",
                      borderRadius: 999,
                      fontSize: 12,
                      fontWeight: 700,
                    }}
                  >
                    ~${Math.round(dayTotal)}
                  </span>
                  {day.date && <span style={{ fontSize: 13, color: "#64748b" }}>{day.date}</span>}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenMap(day.day_index);
                    }}
                    style={{
                      padding: "5px 12px",
                      borderRadius: 999,
                      border: "1px solid #cbd5e1",
                      background: "#fff",
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    📍 Focus Map
                  </button>
                </div>
              </div>

              {isOpen && (
                <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 14 }}>
                  {/* Boarding Pass Strip — ONLY on days that actually have an inter-city flight/train/car/vessel */}
                  {dayLegs.map((leg, i) => (
                    <div
                      key={i}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: 10,
                        padding: "12px 16px",
                        borderRadius: 12,
                        background: "linear-gradient(90deg, #eff6ff 0%, #f8fafc 100%)",
                        border: "1px dashed #60a5fa",
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14, color: "#1e3a8a" }}>
                          {MODE_ICON[leg.mode] || "✈️"} {leg.from_city} → {leg.to_city}
                          {leg.estimated_duration_hours ? ` · ~${leg.estimated_duration_hours}h` : ""}
                          {leg.estimated_distance_km ? ` (${Math.round(leg.estimated_distance_km)} km)` : ""}
                        </div>
                        {leg.notes && (
                          <div style={{ fontSize: 12, color: "#475569", marginTop: 2 }}>{leg.notes}</div>
                        )}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <strong style={{ fontSize: 14, color: "#1d4ed8" }}>
                          ${Math.round(leg.estimated_cost)}
                        </strong>
                        {leg.booking_url && (
                          <a
                            href={leg.booking_url}
                            target="_blank"
                            rel="noreferrer"
                            style={{ fontSize: 12, fontWeight: 700, color: "#2563eb", textDecoration: "none" }}
                          >
                            {t("result.checkFlights")}
                          </a>
                        )}
                      </div>
                    </div>
                  ))}

                  {/* Morning-to-Night Chronological Horizontal Spot Cards */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    {day.spots.map((spot, sIdx) => {
                      const cleanAddr = cleanDisplayAddress(spot.address, spot.name);
                      const hasPhoto = Boolean(spot.image_url);
                      return (
                        <div
                          key={sIdx}
                          style={{
                            display: "grid",
                            gridTemplateColumns: hasPhoto ? "220px 1fr" : "1fr",
                            gap: 16,
                            padding: 14,
                            borderRadius: 14,
                            border: "1px solid #e2e8f0",
                            background: "#fcfdff",
                            alignItems: "center",
                          }}
                        >
                          {hasPhoto && (
                            <img
                              src={spot.image_url!}
                              alt={spot.name}
                              loading="lazy"
                              style={{
                                width: "100%",
                                height: 145,
                                objectFit: "cover",
                                borderRadius: 10,
                                display: "block",
                              }}
                            />
                          )}
                          <div>
                            <div
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "flex-start",
                                gap: 10,
                                flexWrap: "wrap",
                                marginBottom: 6,
                              }}
                            >
                              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                {(spot.start_time || spot.end_time) && (
                                  <span
                                    style={{
                                      background: "#f1f5f9",
                                      color: "#0f172a",
                                      fontFamily: "monospace",
                                      fontSize: 12,
                                      fontWeight: 700,
                                      padding: "3px 8px",
                                      borderRadius: 6,
                                    }}
                                  >
                                    🕒 {spot.start_time || "TBA"} – {spot.end_time || "TBA"}
                                  </span>
                                )}
                                <strong style={{ fontSize: 15 }}>{spot.name}</strong>
                              </div>

                              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                <span
                                  style={{
                                    fontSize: 12,
                                    fontWeight: 700,
                                    color: spot.estimated_cost === 0 ? "#047857" : "#334155",
                                  }}
                                >
                                  {spot.estimated_cost === 0 ? "Free" : `$${Math.round(spot.estimated_cost)}`}
                                </span>
                                <a
                                  href={googleMapsUrl(spot.name, day.city || spot.location)}
                                  target="_blank"
                                  rel="noreferrer"
                                  style={{ fontSize: 12, fontWeight: 600, color: "#2563eb", textDecoration: "none" }}
                                >
                                  Google Maps ↗
                                </a>
                              </div>
                            </div>

                            {cleanAddr && (
                              <div style={{ fontSize: 12, color: "#64748b", marginBottom: 6 }}>
                                📍 {cleanAddr}
                              </div>
                            )}
                            {spot.description && (
                              <p style={{ fontSize: 13.5, color: "#334155", margin: 0, lineHeight: 1.55 }}>
                                {spot.description}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Responsive Meals Grid (Full-width if 1 meal, balanced 2- or 3-col if multiple!) */}
                  {day.meals.length > 0 && (
                    <div>
                      <div
                        style={{
                          fontSize: 11,
                          fontWeight: 800,
                          textTransform: "uppercase",
                          letterSpacing: "0.05em",
                          color: "#64748b",
                          marginBottom: 8,
                        }}
                      >
                        🍽 {t("result.meals")}
                      </div>
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns:
                            day.meals.length === 1
                              ? "1fr"
                              : "repeat(auto-fit, minmax(260px, 1fr))",
                          gap: 12,
                        }}
                      >
                        {day.meals.map((meal, mIdx) => (
                          <div
                            key={mIdx}
                            style={{
                              padding: "12px 14px",
                              borderRadius: 12,
                              background: "#fff7ed",
                              border: "1px solid #fed7aa",
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: 8,
                                marginBottom: 4,
                              }}
                            >
                              <strong style={{ fontSize: 14, color: "#7c2d12" }}>{meal.name}</strong>
                              <span style={{ fontSize: 13, fontWeight: 700, color: "#9a3412" }}>
                                ${Math.round(meal.estimated_cost)}
                              </span>
                            </div>
                            <div
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                marginBottom: 6,
                              }}
                            >
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  textTransform: "capitalize",
                                  background: "#ffedd5",
                                  color: "#9a3412",
                                  padding: "2px 8px",
                                  borderRadius: 6,
                                }}
                              >
                                {meal.meal_type}
                              </span>
                              <a
                                href={googleMapsUrl(meal.name, day.city)}
                                target="_blank"
                                rel="noreferrer"
                                style={{ fontSize: 12, fontWeight: 600, color: "#2563eb", textDecoration: "none" }}
                              >
                                Map ↗
                              </a>
                            </div>
                            {meal.notes && (
                              <p style={{ fontSize: 13, color: "#7c2d12", margin: 0, opacity: 0.9 }}>
                                {meal.notes}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Hotel Card (Full Width) */}
                  {day.hotel && (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: 10,
                        padding: "12px 14px",
                        borderRadius: 12,
                        border: "1px solid #e2e8f0",
                        background: "#f8fafc",
                      }}
                    >
                      <div>
                        <strong style={{ fontSize: 14 }}>
                          🏨 {day.hotel.name} {day.hotel.level ? `(${day.hotel.level})` : ""}
                        </strong>
                        {cleanDisplayAddress(day.hotel.address, day.hotel.name) && (
                          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                            {cleanDisplayAddress(day.hotel.address, day.hotel.name)}
                          </div>
                        )}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <strong style={{ fontSize: 13 }}>${Math.round(day.hotel.estimated_cost)}/night</strong>
                        <a
                          href={googleMapsUrl(day.hotel.name, day.city || day.hotel.location)}
                          target="_blank"
                          rel="noreferrer"
                          style={{ fontSize: 12, fontWeight: 600, color: "#2563eb", textDecoration: "none" }}
                        >
                          Map ↗
                        </a>
                      </div>
                    </div>
                  )}

                  {/* Daily Note */}
                  {day.notes.length > 0 && (
                    <div style={{ fontSize: 13, color: "#475569", paddingTop: 4 }}>
                      💡 {day.notes[day.notes.length - 1]}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};

2. src/components/RouteMapDrawer.tsx (On-Demand Slide-Over Map + Per-Day Flight Arc Fix!)

Key fix:

    selectedDay === null ("Full Route"): draws all intercity_legs (each flight leg gets a dashed blue arc).

    selectedDay === N (e.g. Day 1, Day 3, Day 6): draws ONLY intercity_legs.filter(l => l.departure_day === N) — so Day 1 shows ONLY the single outbound flight, non-flight days show ZERO dashed flight arcs (only a solid emerald local line connecting that day's spots), Day 3 shows ONLY that city-to-city flight/train, and the Last Day shows ONLY the return flight!

Tsx

import React, { useEffect, useMemo } from "react";
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";
import type { DayPlan, TravelLeg } from "./DailyItinerarySection";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  days: DayPlan[];
  intercityLegs: TravelLeg[];
  selectedDay: number | null; // null = Full Route
  onSelectDay: (dayIndex: number | null) => void;
}

/** Generate a smooth curved arc between two lat/lng coordinates for flights. */
function buildCurvedArc(
  from: [number, number],
  to: [number, number],
  steps = 28
): [number, number][] {
  const [lat1, lng1] = from;
  const [lat2, lng2] = to;
  const midLat = (lat1 + lat2) / 2;
  const midLng = (lng1 + lng2) / 2;
  const dist = Math.hypot(lat2 - lat1, lng2 - lng1);
  const offset = Math.min(dist * 0.18, 12);
  const ctrlLat = midLat + offset;
  const ctrlLng = midLng;

  const points: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const lat = (1 - t) ** 2 * lat1 + 2 * (1 - t) * t * ctrlLat + t ** 2 * lat2;
    const lng = (1 - t) ** 2 * lng1 + 2 * (1 - t) * t * ctrlLng + t ** 2 * lng2;
    points.push([lat, lng]);
  }
  return points;
}

const FitBoundsHelper: React.FC<{ points: [number, number][] }> = ({ points }) => {
  const map = useMap();
  useEffect(() => {
    if (!points.length) return;
    if (points.length === 1) {
      map.flyTo(points[0], 13, { duration: 0.6 });
    } else {
      const bounds = L.latLngBounds(points);
      map.flyToBounds(bounds, { padding: [45, 45], maxZoom: 14, duration: 0.7 });
    }
  }, [map, points]);
  return null;
};

export const RouteMapDrawer: React.FC<Props> = ({
  isOpen,
  onClose,
  days,
  intercityLegs,
  selectedDay,
  onSelectDay,
}) => {
  // ONLY show inter-city legs belonging to the selected day (or all legs in Full Route view!)
  const visibleLegs = useMemo(() => {
    const valid = intercityLegs.filter(
      (l) =>
        l.from_latitude != null &&
        l.from_longitude != null &&
        l.to_latitude != null &&
        l.to_longitude != null
    );
    if (selectedDay === null) return valid;
    return valid.filter((l) => l.departure_day === selectedDay);
  }, [intercityLegs, selectedDay]);

  const visibleDays = useMemo(
    () => (selectedDay === null ? days : days.filter((d) => d.day_index === selectedDay)),
    [days, selectedDay]
  );

  const spotMarkers = useMemo(() => {
    const list: Array<{
      key: string;
      pos: [number, number];
      label: string;
      dayIndex: number;
      time?: string;
    }> = [];
    for (const d of visibleDays) {
      for (const s of d.spots) {
        if (s.latitude != null && s.longitude != null) {
          list.push({
            key: `d${d.day_index}-${s.name}`,
            pos: [s.latitude, s.longitude],
            label: s.name,
            dayIndex: d.day_index,
            time: s.start_time && s.end_time ? `${s.start_time}–${s.end_time}` : undefined,
          });
        }
      }
    }
    return list;
  }, [visibleDays]);

  // Solid intra-city walking/transit polyline ONLY when zoomed to a specific day with >=2 spots
  const intraDayPath = useMemo<[number, number][]>(() => {
    if (selectedDay === null || spotMarkers.length < 2) return [];
    return spotMarkers.map((m) => m.pos);
  }, [selectedDay, spotMarkers]);

  const allBoundsPoints = useMemo<[number, number][]>(() => {
    const pts: [number, number][] = spotMarkers.map((m) => m.pos);
    for (const leg of visibleLegs) {
      pts.push([leg.from_latitude!, leg.from_longitude!]);
      pts.push([leg.to_latitude!, leg.to_longitude!]);
    }
    return pts;
  }, [spotMarkers, visibleLegs]);

  if (!isOpen) return null;

  const legStyle = (mode: string) => {
    if (mode === "flight") return { color: "#2563eb", dashArray: "8 8", weight: 2.5 };
    if (mode === "train") return { color: "#0f172a", weight: 3 };
    if (mode === "car") return { color: "#d97706", weight: 3 };
    return { color: "#0284c7", dashArray: "4 6", weight: 2.5 }; // vessel
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: "rgba(15, 23, 42, 0.45)",
        display: "flex",
        justifyContent: "flex-end",
      }}
      onClick={onClose}
    >
      <aside
        style={{
          width: "min(620px, 100vw)",
          height: "100%",
          background: "#fff",
          display: "flex",
          flexDirection: "column",
          padding: 20,
          boxShadow: "-8px 0 30px rgba(15,23,42,0.18)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>🗺️ Interactive Route Map</h3>
          <button
            type="button"
            onClick={onClose}
            style={{
              border: "1px solid #cbd5e1",
              background: "#fff",
              borderRadius: 8,
              padding: "6px 12px",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            ✕ Close
          </button>
        </div>

        {/* Route / Per-Day Selector */}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
          <button
            type="button"
            onClick={() => onSelectDay(null)}
            style={{
              padding: "6px 12px",
              borderRadius: 999,
              border: "none",
              cursor: "pointer",
              fontSize: 12,
              fontWeight: 700,
              background: selectedDay === null ? "#2563eb" : "#f1f5f9",
              color: selectedDay === null ? "#fff" : "#334155",
            }}
          >
            Full Route ({intercityLegs.length} legs)
          </button>
          {days.map((d) => {
            const hasLeg = intercityLegs.some((l) => l.departure_day === d.day_index);
            const active = selectedDay === d.day_index;
            return (
              <button
                key={d.day_index}
                type="button"
                onClick={() => onSelectDay(d.day_index)}
                style={{
                  padding: "6px 12px",
                  borderRadius: 999,
                  border: "none",
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 600,
                  background: active ? "#0f172a" : "#f1f5f9",
                  color: active ? "#fff" : "#334155",
                }}
              >
                {hasLeg ? "✈️ " : ""}Day {d.day_index}
                {d.city ? ` · ${d.city}` : ""}
              </button>
            );
          })}
        </div>

        {/* Leaflet Canvas */}
        <div style={{ flex: 1, borderRadius: 14, overflow: "hidden", border: "1px solid #e2e8f0" }}>
          <MapContainer
            center={allBoundsPoints[0] || [48.8566, 2.3522]}
            zoom={selectedDay === null ? 4 : 12}
            style={{ width: "100%", height: "100%" }}
          >
            <TileLayer
              attribution='&copy; OpenStreetMap contributors &copy; CARTO'
              url="https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png"
            />
            <FitBoundsHelper points={allBoundsPoints} />

            {/* Inter-city legs (strictly filtered to selectedDay when a day is selected!) */}
            {visibleLegs.map((leg, i) => {
              const from: [number, number] = [leg.from_latitude!, leg.from_longitude!];
              const to: [number, number] = [leg.to_latitude!, leg.to_longitude!];
              const positions = leg.mode === "flight" ? buildCurvedArc(from, to) : [from, to];
              return (
                <Polyline
                  key={`leg-${i}-${leg.from_city}-${leg.to_city}`}
                  positions={positions}
                  pathOptions={legStyle(leg.mode)}
                >
                  <Popup>
                    <strong>
                      {leg.from_city} → {leg.to_city}
                    </strong>
                    <br />
                    Day {leg.departure_day} · {leg.mode}
                    {leg.estimated_duration_hours ? ` (~${leg.estimated_duration_hours}h)` : ""}
                  </Popup>
                </Polyline>
              );
            })}

            {/* Intra-day solid local path between spots (NEVER dashed blue flight arc!) */}
            {intraDayPath.length >= 2 && (
              <Polyline
                positions={intraDayPath}
                pathOptions={{ color: "#10b981", weight: 3, opacity: 0.85 }}
              />
            )}

            {/* Day Spot Pins */}
            {spotMarkers.map((m) => (
              <Marker key={m.key} position={m.pos}>
                <Popup>
                  <strong>Day {m.dayIndex}: {m.label}</strong>
                  {m.time && <div>🕒 {m.time}</div>}
                </Popup>
              </Marker>
            ))}
          </MapContainer>
        </div>

        {/* Clean Legend */}
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12, color: "#475569", marginTop: 10 }}>
          <span>🔵 Dashed: Flight Arc (shown only on flight days)</span>
          <span>🟢 Solid: Local Day Route</span>
          <span>⬛ Train · 🟨 Car</span>
        </div>
      </aside>
    </div>
  );
};

How They Connect in Your ResultPage.tsx
Tsx

const [mapOpen, setMapOpen] = useState(false);
const [mapDay, setMapDay] = useState<number | null>(null);

const handleOpenMap = (dayIndex: number | null) => {
  setMapDay(dayIndex);
  setMapOpen(true);
};

// Render full-width DailyItinerarySection + on-demand RouteMapDrawer:
<DailyItinerarySection
  days={itinerary.days}
  intercityLegs={itinerary.intercity_legs}
  weatherByDate={weatherByDate}
  onOpenMap={handleOpenMap}
/>
<RouteMapDrawer
  isOpen={mapOpen}
  onClose={() => setMapOpen(false)}
  days={itinerary.days}
  intercityLegs={itinerary.intercity_legs}
  selectedDay={mapDay}
  onSelectDay={setMapDay}
/>

Summary of What Improves Immediately

    Morning-to-night daily schedules: Full days now plan chronological morning, afternoon, and sunset/evening activities + Lunch & Dinner (no more 10:00 AM sunset or 1-spot days!).

    Clean addresses: Duplicate POI names and "Metropolitan France" clutter are stripped.

    Spacious 100% full-width UI: Horizontal spot cards look crisp, meals automatically adapt to 1/2/3 columns with zero half-empty gaps, and the Map Drawer opens smoothly on demand.

    Accurate per-day flight arcs: Day 1 shows only the outbound flight, middle transfer days show only that transfer leg, non-flight days show only solid local routes, and the final day shows only the return flight.