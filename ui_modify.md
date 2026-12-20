### questions 
2. Weather-Aware Auto-Replanning

Rain & Outdoor Conflict Detection (weather_service.py):
Add a lightweight analyzer that flags any trip day where precipitation probability exceeds 50% (or severe heat/cold alerts trigger) and tags stops in that day that are primarily outdoor (parks, viewpoints, beaches, walking tours).
Targeted Diff Replanning (trip_service.py / travel_agent.py):
Add POST /api/trips/{trip_id}/replan-weather that sends only the affected day + 4–5 nearby indoor alternatives (museums, galleries, covered markets, cafes from places_tool.py) to the LLM.
Return a structured diff (old_stop → suggested_indoor_stop, reason, updated transit time) instead of regenerating the entire itinerary.
One-Click Swap UI (WeatherForecastCard.tsx & AiAdjustmentCard.tsx):
Show a compact banner on flagged days ("Rain expected on Day 2 — 3 outdoor stops affected") with a "Preview Indoor Swaps" button so users can accept or reject each swap individually.
### solution
You handle this with a 3-tier weather horizon—switching automatically from live forecasts to historical climate averages depending on how far away the trip is, and unlocking auto-replanning only when the trip enters the 7-day window.1. The 3-Tier Weather StrategyTrip WindowData SourceConfidenceWhat the App Does0–7 days outLive daily/hourly forecastHighShow exact rain probability & temps. Flag rainy outdoor days and enable one-click indoor swaps.8–14 days outExtended forecast (e.g., Open-Meteo 16-day)LowShow general temperature trends with a "Tentative forecast" badge. Don't push aggressive auto-replanning yet.15+ days out (1 month+)Historical climate normals (multi-year average for those dates)SeasonalShow typical highs/lows, average rainy days, and packing tips. Pre-attach optional "Rainy-Day Plan B" indoor backups without altering the main schedule.
2. Query the exact trip date window for the past 3–5 years (e.g., if the trip is May 10–14, fetch May 10–14 from the last 5 years) and average the daily highs, lows, and precipitation.Meteostat (Free Python library / API): Provides pre-computed monthly climate normals directly by coordinates.Cache aggressively in Redis (cache_service.py): Climate averages for (city, month) never change—cache them with a 30-day TTL so you rarely hit the external API twice.
3. Unified Response Shape (weather_service.py)Have weather_service.py return a single normalized structure with a mode flag so the frontend doesn't have to guess:Python{
    "mode": "climate_average",  # "live_forecast" | "extended_trend" | "climate_average"
    "can_auto_replan": False,   # True only when mode == "live_forecast"
    "summary": "Typically mild (16°C–22°C) with ~30% chance of light rain.",
    "days": [
        {
            "date": "2027-01-20",
            "temp_min": 14,
            "temp_max": 21,
            "precip_prob": 30,
            "condition": "partly_cloudy",
            "is_rain_risk": False,
        }
    ],
}
4. How the UX Works Over TimeWhen planning 1 month ahead:WeatherForecastCard.tsx displays a "Typical Weather for [Month]" label instead of pretending it's a live forecast, plus a note: "Live forecast & rain replanning unlock 7 days before departure."Your planner prompt still uses the seasonal average to avoid bad seasonal choices (e.g., outdoor water parks in winter) and to add packing advice.When the trip is ≤ 7 days away ("Pre-Trip Refresh"):When the user reopens their saved trip from History.tsx (or clicks a "Refresh Live Weather" button in WeatherForecastCard.tsx), weather_service.py sees the dates are now within 7 days and switches to mode: "live_forecast".If rain is now detected on a day with outdoor stops, AiAdjustmentCard.tsx lights up with "Rain forecast updated for Day 2 — Preview Indoor Swaps".Here is a concrete, drop-in implementation blueprint for Weather-Aware Auto-Replanning across your backend and frontend.

1. Schemas (backend/app/schemas/trip.py)
Define explicit request/response models so the LLM output and frontend diff preview stay strictly typed:

Python
from pydantic import BaseModel
from typing import Literal, Optional


class WeatherConflictStop(BaseModel):
    stop_index: int
    name: str
    reason: str  # e.g., "outdoor_park", "viewpoint"


class WeatherConflictDay(BaseModel):
    day_index: int
    date: str
    alert_type: Literal["rain", "extreme_heat", "extreme_cold", "storm"]
    precip_prob: Optional[int] = None
    temp_max: Optional[float] = None
    temp_min: Optional[float] = None
    summary: str
    affected_stops: list[WeatherConflictStop]


class IndoorStopCandidate(BaseModel):
    name: str
    category: str
    address: Optional[str] = None
    lat: Optional[float] = None
    lng: Optional[float] = None
    estimated_duration_minutes: int = 90
    description: str


class WeatherSwapSuggestion(BaseModel):
    swap_id: str
    day_index: int
    stop_index: int
    original_stop_name: str
    suggested_stop: IndoorStopCandidate
    reason: str
    updated_transit_minutes: Optional[int] = None


class WeatherReplanRequest(BaseModel):
    day_index: int


class WeatherReplanResponse(BaseModel):
    trip_id: str
    day_index: int
    weather_summary: str
    swaps: list[WeatherSwapSuggestion]
2. Rain & Outdoor Conflict Detection (backend/app/services/weather_service.py)
Keep detection deterministic and fast (no LLM call needed) so it can run automatically whenever a trip's weather is loaded:

Python
OUTDOOR_KEYWORDS = {
    "park", "garden", "beach", "viewpoint", "overlook", "trail", "hike",
    "walking tour", "plaza", "square", "zoo", "botanical", "promenade",
    "waterfront", "pier", "island", "boat", "ferry", "outdoor", "street market",
}

INDOOR_OVERRIDE_KEYWORDS = {
    "museum", "gallery", "mall", "aquarium", "cathedral", "church",
    "palace", "theater", "theatre", "cafe", "restaurant", "indoor", "covered market",
}


def is_primarily_outdoor(stop: dict) -> bool:
    text = " ".join([
        str(stop.get("name", "")),
        str(stop.get("category", "")),
        str(stop.get("description", "")),
    ]).lower()

    if any(k in text for k in INDOOR_OVERRIDE_KEYWORDS):
        return False
    return any(k in text for k in OUTDOOR_KEYWORDS)


def detect_weather_conflicts(trip: dict, forecast_days: list[dict]) -> list[dict]:
    """Flag days with >50% rain or extreme temps that contain outdoor stops."""
    forecast_by_date = {d["date"][:10]: d for d in forecast_days if d.get("date")}
    conflicts = []

    for day_idx, day in enumerate(trip.get("days", [])):
        date_key = str(day.get("date", ""))[:10]
        wx = forecast_by_date.get(date_key)
        if not wx:
            continue

        precip = wx.get("precip_prob") or 0
        t_max = wx.get("temp_max")
        t_min = wx.get("temp_min")

        alert_type = None
        if precip > 50:
            alert_type = "rain"
        elif t_max is not None and t_max >= 36:
            alert_type = "extreme_heat"
        elif t_min is not None and t_min <= 0:
            alert_type = "extreme_cold"

        if not alert_type:
            continue

        stops = day.get("stops") or day.get("activities") or []
        affected = [
            {
                "stop_index": idx,
                "name": s.get("name") or s.get("title") or f"Stop {idx + 1}",
                "reason": "outdoor_activity",
            }
            for idx, s in enumerate(stops)
            if is_primarily_outdoor(s)
        ]

        if affected:
            conflicts.append({
                "day_index": day_idx,
                "date": date_key,
                "alert_type": alert_type,
                "precip_prob": precip,
                "temp_max": t_max,
                "temp_min": t_min,
                "summary": wx.get("summary") or f"{alert_type.replace('_', ' ').title()} expected",
                "affected_stops": affected,
            })

    return conflicts
3. Targeted Diff Replanning (trip_service.py + routes/trip.py)
Instead of regenerating the whole itinerary, fetch 4–5 nearby indoor places from places_tool.py and ask the LLM for a structured swap list for only that day.

A. Service method in backend/app/services/trip_service.py
Python
async def replan_day_for_weather(trip_id: str, day_index: int) -> WeatherReplanResponse:
    trip = storage_service.get_trip(trip_id)
    if not trip or day_index >= len(trip.get("days", [])):
        raise ValueError("Trip or day not found")

    day = trip["days"][day_index]
    stops = day.get("stops") or day.get("activities") or []
    outdoor_stops = [
        {"stop_index": i, **s}
        for i, s in enumerate(stops)
        if is_primarily_outdoor(s)
    ]

    if not outdoor_stops:
        return WeatherReplanResponse(
            trip_id=trip_id, day_index=day_index, weather_summary="", swaps=[]
        )

    # 1. Fetch 4-5 nearby indoor candidates using existing places_tool
    city = day.get("city") or trip.get("destination")
    indoor_candidates = await places_tool.search_places(
        query=f"best indoor museums art galleries covered markets cafes in {city}",
        limit=5,
    )

    # 2. Ask LLM to return ONLY a structured diff (JSON matching list[WeatherSwapSuggestion])
    prompt = f"""
    Weather alert on Day {day_index + 1} in {city}.
    Replace ONLY the outdoor stops below with suitable indoor alternatives from the candidates list.
    Keep indoor stops untouched. Minimize transit time between adjacent stops.

    Full Day Schedule: {stops}
    Outdoor Stops to Replace: {outdoor_stops}
    Nearby Indoor Candidates: {indoor_candidates}

    Return valid JSON matching: {{ "swaps": [WeatherSwapSuggestion, ...] }}
    """

    swaps = await travel_agent.generate_structured_weather_swaps(prompt, day_index=day_index)

    return WeatherReplanResponse(
        trip_id=trip_id,
        day_index=day_index,
        weather_summary=day.get("weather_summary", "Rain expected"),
        swaps=swaps,
    )
B. Route in backend/app/api/routes/trip.py
Python
@router.post("/{trip_id}/replan-weather", response_model=WeatherReplanResponse)
async def replan_weather(trip_id: str, payload: WeatherReplanRequest):
    try:
        return await trip_service.replan_day_for_weather(trip_id, payload.day_index)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
(When the user clicks Apply Selected Swaps on the frontend, either send the accepted swaps to a small POST /api/trips/{trip_id}/apply-weather-swaps endpoint or update the day via your existing trip update endpoint.)

4. One-Click Swap UI (WeatherForecastCard.tsx & AiAdjustmentCard.tsx)
A. Compact Banner in WeatherForecastCard.tsx
When conflicts contains an entry for a day, render an inline alert strip directly inside the forecast card:

TypeScript
{conflict && (
  <div className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-amber-300/60 bg-amber-50/70 px-3 py-2 text-xs dark:border-amber-700/50 dark:bg-amber-950/30">
    <span>
      <strong>Day {conflict.day_index + 1}:</strong> Rain expected ({conflict.precip_prob}%) —{' '}
      {conflict.affected_stops.length} outdoor{' '}
      {conflict.affected_stops.length === 1 ? 'stop' : 'stops'} affected
    </span>
    <button
      type="button"
      onClick={() => onPreviewWeatherSwaps(conflict.day_index)}
      disabled={isLoadingSwaps}
      className="shrink-0 rounded-md bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-700 disabled:opacity-50"
    >
      {isLoadingSwaps ? 'Finding indoor spots...' : 'Preview Indoor Swaps'}
    </button>
  </div>
)}
B. Individual Accept / Reject Diff in AiAdjustmentCard.tsx
Display each WeatherSwapSuggestion as a side-by-side diff card with per-item toggles so the user stays in full control:

TypeScript
// Track accepted swap_ids in state: default all selected
const [acceptedIds, setAcceptedIds] = useState<Set<string>>(
  () => new Set(swaps.map((s) => s.swap_id)),
);

const toggleSwap = (id: string) => {
  setAcceptedIds((prev) => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });
};

// Render each swap row:
{swaps.map((swap) => {
  const accepted = acceptedIds.has(swap.swap_id);
  return (
    <div key={swap.swap_id} className="rounded-lg border p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-muted-foreground line-through">{swap.original_stop_name}</div>
          <div className="font-semibold text-foreground">→ {swap.suggested_stop.name}</div>
          <p className="mt-1 text-xs text-muted-foreground">
            {swap.reason}
            {swap.updated_transit_minutes != null && ` · ~${swap.updated_transit_minutes} min transit`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => toggleSwap(swap.swap_id)}
          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
            accepted ? 'bg-emerald-600 text-white' : 'bg-muted text-muted-foreground'
          }`}
        >
          {accepted ? 'Accepted' : 'Rejected'}
        </button>
      </div>
    </div>
  );
})}

<button
  type="button"
  disabled={acceptedIds.size === 0}
  onClick={() => onApplySwaps(swaps.filter((s) => acceptedIds.has(s.swap_id)))}
>
  Apply {acceptedIds.size} Selected {acceptedIds.size === 1 ? 'Swap' : 'Swaps'}
</button>
5. Quick Tests to Add
Backend (backend/tests/test_weather_replan.py):

is_primarily_outdoor returns True for "Central Park" / "Sunset Viewpoint" and False for "National Museum" / "Covered Market".

detect_weather_conflicts triggers when precip_prob == 60 and ignores days with precip_prob == 30 or days with only indoor stops.

POST /api/trips/{trip_id}/replan-weather returns structured swaps (with places_tool and LLM mocked) and does not mutate the saved trip until swaps are applied.

Frontend:

Banner renders only for flagged days.

Toggling a swap off excludes it from the onApplySwaps payload.