## Qestion:
in the generated itenerary, the trip always starts from morning, 09:30 or 10:00, but sometimes the first is about flight or train or bus or ferry, it shouldn't be 09:30, so the first day should indicate the flight, or on the road. Speaking about this, how could we get a precise flight information, such as the flight name, CA998, from 18:00 to 01:00 +1. How could we improve this

## Solution
There are two separate issues causing this in your current backend: your schema and prompts bias every day toward morning sightseeing without time-anchoring it to transit, and plan_intercity_route doesn't supply real schedules for the LLM to anchor to.   1. Why Day 1 Always Starts at 09:30 Right NowThree specific places in your code push the model to hallucinate a 09:30 start:No timestamps on AgentIntercityLegDraft: Your inter-city leg model only tracks departure_day and estimated_duration_hours, so the LLM has no departure_time or arrival_time to schedule around.   Empty-day repair forces sightseeing: repair_empty_days_if_needed flags any day where not d.spots or not d.meals as broken and forces the LLM to fill in spots—even if Day 1 is a 12-hour overnight flight.   Prompt & field examples bias toward morning: AgentSpotDraft.start_time literally gives '09:30' as its first example, and build_planner_system_prompt tells the agent to include 1-2 lighter spots on arrival days without forbidding sightseeing before landing.   2. How to Get Real Flight Numbers & Exact Times (e.g., CA998, 18:00 → 01:00 +1)Never ask the LLM to generate flight numbers from memory—it will hallucinate retired routes or wrong times. Instead, upgrade plan_intercity_route (or add a dedicated search_flights tool) to fetch live schedules and cache them in Redis using the same pattern you already use in places_tool.py.   Best API options for real schedules:ProviderWhat You GetTrade-offAmadeus Self-Service (Flight Offers Search)Real flight numbers (CA998), exact local departure/arrival ISO timestamps, terminals, duration, and live USD fares.Free test tier; requires IATA codes (map city → IATA first via Amadeus Airport/City Search or a static lookup table).SerpApi (Google Flights)Exact flight numbers, layovers, carbon/price data, and +1 day offsets in clean JSON.Easiest to integrate and best global coverage, but paid after a small free monthly quota.Duffel APIModern REST API with full offer/schedule payloads and airline metadata.Great developer experience; requires account approval for live production pricing.Recommended fallback strategy:User-provided transit first: Add optional outbound_flight_info / arrival_time slots to chat_intake_agent.py so if a user says "I'm on CA998 landing at 01:00+1", you bypass guessing completely.Live API second: Call Amadeus/SerpApi in plan_intercity_route when mode == "flight" and a departure_date is known, caching by (origin_iata, dest_iata, date) with a 6–12 hour TTL.Honest estimation fallback: If no flight API key is configured (or for trains/ferries without a live API), return a realistic window with is_estimated: true and service_number: null—never a fake flight number.3. Schema & Repair Fixes (parsers.py)Add schedule metadata to AgentIntercityLegDraft, add a kind discriminator to AgentSpotDraft so transit renders directly in the daily timeline, and stop repair_empty_days_if_needed from overwriting pure transit days.   Pythonclass AgentIntercityLegDraft(BaseModel):
    from_city: str = Field(..., description="Departure city")
    to_city: str = Field(..., description="Arrival city")
    mode: str = Field(default="flight", description="'flight', 'train', 'car', or 'vessel'")
    departure_day: int = Field(..., ge=1)
    # --- New schedule fields ---
    carrier: str | None = Field(default=None, description="Airline or operator, e.g. 'Air China', 'PKP Intercity'")
    service_number: str | None = Field(default=None, description="Verified flight/train number, e.g. 'CA998' (null if estimated)")
    departure_hub: str | None = Field(default=None, description="Airport IATA or station, e.g. 'WAW'")
    arrival_hub: str | None = Field(default=None, description="Arrival airport IATA or station, e.g. 'PEK'")
    departure_time: str | None = Field(default=None, description="Local 24h departure time HH:MM, e.g. '18:00'")
    arrival_time: str | None = Field(default=None, description="Local 24h arrival time HH:MM, e.g. '01:00'")
    arrival_day_offset: int = Field(default=0, ge=0, description="0 = same day, 1 = next day (+1), 2 = +2 days")
    is_estimated: bool = Field(default=True, description="False only when backed by live schedule API or user input")
    # ... existing distance, duration, cost, notes ...
On AgentSpotDraft, add a kind field:Python    kind: Literal["sightseeing", "transit", "checkin", "rest"] = Field(
        default="sightseeing",
        description="Use 'transit' for flights/trains/ferries/drives, 'checkin' for hotel drop-off, 'sightseeing' for attractions",
    )
Then update repair_empty_days_if_needed so a day with a transit leg isn't treated as empty:Pythontransit_days = {leg.departure_day for leg in draft.intercity_legs}
empty_days = [
    d.day_index
    for d in draft.days
    if (not d.spots and d.day_index not in transit_days)
    or (not d.meals and d.day_index not in transit_days)
]
4. Prompt & Critic Enforcement (travel_prompts.py)Update build_planner_system_prompt and build_critic_prompts to enforce hard time-anchoring:   In build_planner_system_prompt:Require that any day with an intercity_leg includes a kind="transit" block in spots using the leg's departure_time and arrival_time (e.g., 18:00–01:00 (+1): Flight CA998 WAW → PEK).Enforce a buffer rule: no destination sightseeing before arrival_time + 90 min (for international flights) or + 45 min (for trains/domestic). If arrival_day_offset >= 1 or arrival is after 19:00, Day 1 should contain only the transit block and hotel check-in/rest—no sightseeing.In build_critic_prompts:Add a strict Transit-Time Consistency violation: fail notes_score and grounding_score if any destination sightseeing spot starts before the inbound leg's arrival time + buffer, or if a flight number is invented when plan_intercity_route returned is_estimated: true.

Right now, plan_intercity_route only accepts from_city, to_city, and preferred_mode—it has no departure_date, which any live flight/train schedule API requires.   Here is how to upgrade intercity_tool.py and wire a live schedule lookup with Redis caching and graceful fallback into intercity_service.py.1. Update intercity_tool.py to Accept departure_dateAdd an optional departure_date (YYYY-MM-DD) parameter so the agent can pass the exact leg date (e.g., start_date for outbound, end_date for return):   Pythonfrom __future__ import annotations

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
    - `preferred_mode`: 'auto', 'flight', 'train', 'car', or 'vessel'.
    - `departure_date`: ISO date 'YYYY-MM-DD' for this leg (REQUIRED when checking flights so live
      schedules like CA998 18:00 -> 01:00 +1 can be fetched).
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
(Also update build_planner_system_prompt in travel_prompts.py from plan_intercity_route(from_city, to_city, preferred_mode) to plan_intercity_route(from_city, to_city, preferred_mode, departure_date) so the LLM always passes the date.)   2. Add Live Flight Schedules in intercity_service.py (with Redis Cache & Fallback)Keep your existing haversine/heuristic estimate_intercity_route as the baseline, then enrich it with a live flight lookup whenever recommended_mode == "flight" and departure_date is provided.Here is a clean Amadeus Self-Service implementation (same httpx + cache_service pattern you already use in places_tool.py):   Pythonfrom datetime import datetime
import httpx
from app.services.cache_service import get_cached_json, set_cached_json

AMADEUS_AUTH_URL = "https://test.api.amadeus.com/v1/security/oauth2/token"
AMADEUS_FLIGHTS_URL = "https://test.api.amadeus.com/v2/shopping/flight-offers"
AMADEUS_LOCATIONS_URL = "https://test.api.amadeus.com/v1/reference-data/locations"


def _get_amadeus_token(client_id: str, client_secret: str) -> str | None:
    cached = get_cached_json("amadeus:oauth_token")
    if cached and cached.get("access_token"):
        return cached["access_token"]

    with httpx.Client(timeout=10) as client:
        resp = client.post(
            AMADEUS_AUTH_URL,
            data={
                "grant_type": "client_credentials",
                "client_id": client_id,
                "client_secret": client_secret,
            },
        )
        resp.raise_for_status()
        data = resp.json()
        ttl = max(int(data.get("expires_in", 1700)) - 60, 60)
        set_cached_json("amadeus:oauth_token", {"access_token": data["access_token"]}, expire_seconds=ttl)
        return data["access_token"]


def _resolve_city_iata(city: str, token: str) -> str | None:
    cache_key = f"amadeus:iata:{city.strip().lower()}"
    cached = get_cached_json(cache_key)
    if cached is not None:
        return cached.get("iata")

    with httpx.Client(timeout=10) as client:
        resp = client.get(
            AMADEUS_LOCATIONS_URL,
            params={"keyword": city, "subType": "CITY,AIRPORT", "page[limit]": 1},
            headers={"Authorization": f"Bearer {token}"},
        )
        resp.raise_for_status()
        items = resp.json().get("data", [])
        iata = items[0]["iataCode"] if items else None
        set_cached_json(cache_key, {"iata": iata}, expire_seconds=86400 * 30)
        return iata


def fetch_flight_schedules(
    from_city: str,
    to_city: str,
    departure_date: str,
    client_id: str,
    client_secret: str,
    limit: int = 3,
) -> list[dict]:
    """Return top scheduled flights with exact carrier, flight number, local times, and +N day offset."""
    cache_key = f"flights:v1:{from_city.lower()}:{to_city.lower()}:{departure_date}"
    cached = get_cached_json(cache_key)
    if cached is not None:
        return cached

    token = _get_amadeus_token(client_id, client_secret)
    if not token:
        return []

    origin_iata = _resolve_city_iata(from_city, token)
    dest_iata = _resolve_city_iata(to_city, token)
    if not origin_iata or not dest_iata:
        return []

    with httpx.Client(timeout=15) as client:
        resp = client.get(
            AMADEUS_FLIGHTS_URL,
            params={
                "originLocationCode": origin_iata,
                "destinationLocationCode": dest_iata,
                "departureDate": departure_date,
                "adults": 1,
                "currencyCode": "USD",
                "max": limit,
            },
            headers={"Authorization": f"Bearer {token}"},
        )
        resp.raise_for_status()
        offers = resp.json().get("data", [])

    schedules: list[dict] = []
    for offer in offers:
        itinerary = offer["itineraries"][0]
        segments = itinerary["segments"]
        first_seg, last_seg = segments[0], segments[-1]

        dep_dt = datetime.fromisoformat(first_seg["departure"]["at"])
        arr_dt = datetime.fromisoformat(last_seg["arrival"]["at"])
        day_offset = (arr_dt.date() - dep_dt.date()).days

        schedules.append({
            "carrier": first_seg["carrierCode"],
            "service_number": f"{first_seg['carrierCode']}{first_seg['number']}",
            "departure_hub": first_seg["departure"]["iataCode"],
            "arrival_hub": last_seg["arrival"]["iataCode"],
            "departure_time": dep_dt.strftime("%H:%M"),
            "arrival_time": arr_dt.strftime("%H:%M"),
            "arrival_day_offset": max(day_offset, 0),
            "stops": len(segments) - 1,
            "cost_per_person_usd": float(offer["price"]["grandTotal"]),
            "is_estimated": False,
        })

    set_cached_json(cache_key, schedules, expire_seconds=21600)  # 6h TTL
    return schedules
3. Standardized Return Payload from estimate_intercity_routeInside estimate_intercity_route(...), attach a scheduled_options list to your existing return dict:When Amadeus returns flights: scheduled_options contains the 1–3 real flights (e.g., CA998, 18:00 → 01:00, arrival_day_offset: 1, is_estimated: false). The LLM picks the best fit for the user's budget/pace and anchors Day 1's timeline to it.When no API key is set (or for train/car/vessel): return scheduled_options: [] and is_estimated: true with a default realistic departure window (e.g., suggested_departure_window: "09:00-11:00"), and instruct the LLM to label the transit block as "Estimated transit" with service_number: null.

intercity_service.py is the exact right place to wire this in. Your geocoding, transoceanic/island checks, Redis caching, and heuristic fallback are already solid, so you only need to layer live schedule enrichment on top of estimate_intercity_route without breaking your existing offline/no-key behavior.   Exact Changes to Make in intercity_service.pyAdd departure_date: str | None = None to estimate_intercity_route:Pythondef estimate_intercity_route(
    from_city: str,
    to_city: str,
    preferred_mode: str = "auto",
    travelers: int = 2,
    departure_date: str | None = None,
) -> dict[str, Any]:
Enrich with live schedules when recommended_mode == "flight" and departure_date is provided (right before the final return dict):Pythonscheduled_options: list[dict[str, Any]] = []
if recommended_mode == "flight" and departure_date and AMADEUS_CLIENT_ID and AMADEUS_CLIENT_SECRET:
    try:
        scheduled_options = fetch_flight_schedules(
            from_city=g_from["city"] if g_from else from_city,
            to_city=g_to["city"] if g_to else to_city,
            departure_date=departure_date,
            client_id=AMADEUS_CLIENT_ID,
            client_secret=AMADEUS_CLIENT_SECRET,
        )
    except Exception as exc:
        logger.warning("Live flight schedule lookup failed (%s -> %s): %s", from_city, to_city, exc)

# If live flights were found, anchor the cost/duration to the top option
if scheduled_options:
    top = scheduled_options[0]
    rec_cost_pp = top["cost_per_person_usd"]
    rec_group_cost = round(rec_cost_pp * safe_travelers, 2)
    is_estimated = False
else:
    is_estimated = True
Add departure_date, is_estimated, and scheduled_options to the returned dict:Pythonreturn {
    # ... your existing fields ...
    "departure_date": departure_date,
    "is_estimated": is_estimated,
    "scheduled_options": scheduled_options,
    "booking_url": build_intercity_booking_url(from_city, to_city, recommended_mode, departure_date),
    # ...
}
Quick bonus in build_intercity_booking_url:
Pass departure_date into the Google Flights query so the clickable link opens the exact travel date instead of a generic search:   Pythondate_suffix = f" on {departure_date}" if departure_date else ""
q = quote_plus(f"Flights from {from_city} to {to_city}{date_suffix}")
Full Data Flow Once Connectedtravel_prompts.py instructs the agent to pass departure_date to plan_intercity_route.   intercity_tool.py forwards departure_date to estimate_intercity_route.   intercity_service.py returns real scheduled_options (e.g., CA998, 18:00 → 01:00, arrival_day_offset: 1, is_estimated: false) or falls back cleanly to your haversine estimate with is_estimated: true.   parsers.py stores those fields on AgentIntercityLegDraft and lets Day 1 start with a kind="transit" block instead of forcing a 09:30 sightseeing spot.