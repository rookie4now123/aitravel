I found some bugs, after clicking the viewroutemap button, the map will came out, but why it is only on the right half side? and in our previous version, we can find hotel , viewspots and restarants on the map, now there is only one blue point.

I spotted 3 separate bugs directly from your screenshot—two in the frontend map component and one hidden backend bug behind the dimmed background!
What Caused Each Bug

    Why there was only ONE blue dot in the center of Paris (Hidden Backend Bug!):

        Look closely behind the dimmed overlay on the left: it says "Paris Day 1 - curated full-day exploration", "Paris recommended attractions 1", and "Paris Local Bistro (Lunch)".

        That means travel_agent.py failed structured parsing and fell back to the offline template! Because "Paris recommended attractions 1" isn't a real place, geocoding put everything on the exact same Paris city-center dot (48.8566, 2.3522).

        Why it failed: Vertex AI's strict JSON Schema compiler often rejects min_length/max_length (minItems/maxItems) on nested lists (AgentDayDraft.spots / meals), and when _invoke_structured fell back to raw llm.invoke(), it didn't include the JSON schema in the fallback prompt!

    Why Hotel & Restaurant pins disappeared:

        In RouteMapDrawer.tsx, we only looped over d.spots and skipped d.hotel and d.meals!

    Why the map was only on the right half (with text bleeding through):

        The drawer was pinned to the right (width: 620px), and your CSS overlay made the panel background semi-transparent so the page header bled through behind "Interactive Route Map".

Fix 1 (Backend): Fix AgentDayDraft Vertex AI Schema & Raw JSON Fallback (app/agents/travel_agent.py)

    Remove min_length / max_length from AgentDayDraft.spots and AgentDayDraft.meals so Vertex AI's schema compiler accepts it cleanly:
    class AgentDayDraft(BaseModel):
    """Complete morning-to-night structured plan for one day."""

    day_index: int = Field(..., ge=1)
    city: str | None = Field(default=None, description="City where this day takes place")
    theme: str = Field(..., description="Short evocative theme for the day")
    spots: list[AgentSpotDraft] = Field(
        default_factory=list,
        description=(
            "Chronological morning-to-night spots/activities: 2-4 spots on full exploration days, "
            "1-2 lighter spots on flight/train arrival or departure days."
        ),
    )
    meals: list[AgentMealDraft] = Field(
        default_factory=list,
        description="Daily dining recommendations (typically 2 meals: lunch and dinner).",
    )
    hotel_name: str | None = Field(
        default=None,
        description="Recommended real hotel name matching hotel_level (null on final return-flight day)",
    )
    hotel_cost_per_night: float | None = Field(default=None, ge=0, description="Nightly room rate in USD")
    transport_mode: str | None = Field(default=None, description="Primary local transport mode")
    transport_cost_per_person: float | None = Field(default=None, ge=0, description="Daily local transport cost per person in USD")
    daily_note: str = Field(..., description="Brief morning-to-night pacing, weather, and logistics note")

  Make _invoke_structured resilient in app/agents/travel_agent.py so if with_structured_output ever fails on Vertex AI, the fallback explicitly asks for JSON matching schema_cls.model_json_schema() and logs the exact error:
    def _invoke_structured(
    llm,
    schema_cls: type[BaseModel],
    messages: list[BaseMessage],
    step_name: str = "structured_call",
    tracker: AgentRunTracker | None = None,
):
    """Invoke LLM with structured output, capturing tokens and falling back cleanly to schema-guided JSON."""
    t0 = time.monotonic()
    try:
        structured_llm = llm.with_structured_output(schema_cls, include_raw=True)
        bundle = structured_llm.invoke(messages)
        duration_ms = int(round((time.monotonic() - t0) * 1000))

        if isinstance(bundle, dict) and "parsed" in bundle:
            if tracker is not None:
                tracker.record_llm_call(step_name, duration_ms, bundle.get("raw"))
            parsed = bundle.get("parsed")
            if parsed is not None:
                return (
                    parsed
                    if isinstance(parsed, schema_cls)
                    else schema_cls.model_validate(parsed)
                )
            if bundle.get("parsing_error"):
                logger.warning("[travel_agent] %s parsing_error: %s", step_name, bundle["parsing_error"])
            raw_msg = bundle.get("raw")
            if raw_msg is not None:
                json_text = _extract_json_object(_extract_raw_text(raw_msg))
                if json_text is not None:
                    return schema_cls.model_validate(json.loads(json_text))
        elif bundle is not None:
            if tracker is not None:
                tracker.record_llm_call(step_name, duration_ms, None)
            return (
                bundle
                if isinstance(bundle, schema_cls)
                else schema_cls.model_validate(bundle)
            )
    except Exception as exc:
        logger.warning(
            "[travel_agent] Structured %s failed (%s: %s); trying schema-guided JSON fallback.",
            schema_cls.__name__,
            type(exc).__name__,
            exc,
        )

    # Schema-guided raw JSON fallback (always instructs exact JSON structure!)
    t1 = time.monotonic()
    try:
        schema_hint = HumanMessage(
            content=(
                "Return ONLY a single valid JSON object (no markdown fences, no commentary) "
                f"strictly matching this JSON schema:\n{json.dumps(schema_cls.model_json_schema(), ensure_ascii=False)}"
            )
        )
        response = llm.invoke([*messages, schema_hint])
        duration_ms = int(round((time.monotonic() - t1) * 1000))
        if tracker is not None:
            tracker.record_llm_call(f"{step_name}_fallback", duration_ms, response)
        json_text = _extract_json_object(_extract_raw_text(response))
        if json_text is not None:
            return schema_cls.model_validate(json.loads(json_text))
        logger.warning("[travel_agent] Fallback JSON extraction returned None for %s.", step_name)
    except Exception as fallback_exc:
        logger.warning(
            "[travel_agent] %s JSON fallback failed: %s: %s",
            schema_cls.__name__,
            type(fallback_exc).__name__,
            fallback_exc,
        )
    return None
  
Fix 2 (Backend): Support Coordinates on Restaurants (MealItem)

    In app/schemas/trip.py, add optional geo fields to MealItem (100% backward-compatible):
    class MealItem(BaseModel):
    """Single meal arrangement."""

    name: str = Field(..., description="Restaurant or meal suggestion name")
    meal_type: str = Field(..., description="Breakfast, lunch, dinner, etc.")
    estimated_cost: float = Field(default=0.0, ge=0, description="Estimated cost")
    notes: str | None = Field(default=None, description="Additional notes")
    address: str | None = Field(default=None, description="Restaurant address")
    latitude: float | None = Field(default=None, description="Restaurant latitude")
    longitude: float | None = Field(default=None, description="Restaurant longitude")

In app/services/map_service.py, enrich day.meals alongside day.spots and day.hotel inside enrich_itinerary_with_map_data (using day.city or city or itinerary.destination so multi-city trips geocode inside the right city!):
  def _enrich_meal(
      meal: MealItem,
      city: str | None = None,
      client: httpx.Client | None = None,
  ) -> bool:
      place = _pick_best_place(meal.name, city=city, client=client)
      if place is None:
          return False
      meal.address = place.get("address") or meal.address
      meal.latitude = place.get("latitude")
      meal.longitude = place.get("longitude")
      return True
  (And in your enrich_itinerary_with_map_data loop, use day_city = day.city or city or itinerary.destination for spots, hotels, meals, and transport!)

Fix 3 (Frontend): Centered Full-Size Solid Modal Map + Spot 🔵, Hotel 🏨 & Restaurant 🍽 Pins

Replaces the half-screen right drawer with a large, solid-white centered modal (92vw × 88vh) so nothing bleeds through, restores all 3 pin types with distinct color-coded Leaflet icons, calls map.invalidateSize() so tiles always fill the box cleanly, spreads apart any identical coordinates slightly so pins never hide behind each other, and keeps the per-day flight arc filter!

Replace RouteMapDrawer.tsx with src/components/RouteMapModal.tsx:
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

type PinKind = "spot" | "hotel" | "meal";

interface MapPin {
  key: string;
  kind: PinKind;
  pos: [number, number];
  title: string;
  subtitle?: string;
  dayIndex: number;
  badgeText: string;
}

function makeBadgeIcon(kind: PinKind, text: string): L.DivIcon {
  const styles: Record<PinKind, { bg: string; border: string }> = {
    spot: { bg: "#2563eb", border: "#ffffff" },   // Blue circle: Spots
    hotel: { bg: "#0f172a", border: "#ffffff" },  // Dark pill: Hotel
    meal: { bg: "#ea580c", border: "#ffffff" },   // Orange circle: Restaurant/Meal
  };
  const { bg, border } = styles[kind];
  return L.divIcon({
    className: "custom-map-pin",
    html: `<div style="
      background:${bg};
      color:#fff;
      border:2px solid ${border};
      border-radius:999px;
      padding:3px 8px;
      font-size:11px;
      font-weight:800;
      white-space:nowrap;
      box-shadow:0 3px 10px rgba(15,23,42,0.32);
      transform:translate(-50%,-50%);
      display:inline-flex;
      align-items:center;
      justify-content:center;
    ">${text}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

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

/** Gently separate pins that share identical coordinates so none are hidden underneath. */
function spreadDuplicatePins(pins: MapPin[]): MapPin[] {
  const coordCount = new Map<string, number>();
  return pins.map((pin) => {
    const key = `${pin.pos[0].toFixed(4)},${pin.pos[1].toFixed(4)}`;
    const count = coordCount.get(key) || 0;
    coordCount.set(key, count + 1);
    if (count === 0) return pin;
    const angle = count * 1.4;
    const radius = 0.00045 * Math.ceil(count / 2);
    return {
      ...pin,
      pos: [pin.pos[0] + Math.sin(angle) * radius, pin.pos[1] + Math.cos(angle) * radius],
    };
  });
}

const MapViewportController: React.FC<{ points: [number, number][]; isOpen: boolean }> = ({
  points,
  isOpen,
}) => {
  const map = useMap();
  useEffect(() => {
    if (!isOpen) return;
    // Ensure Leaflet recalculates modal dimensions cleanly
    const timer = setTimeout(() => {
      map.invalidateSize();
      if (!points.length) return;
      if (points.length === 1) {
        map.flyTo(points[0], 13, { duration: 0.5 });
      } else {
        const bounds = L.latLngBounds(points);
        map.flyToBounds(bounds, { padding: [55, 55], maxZoom: 14, duration: 0.6 });
      }
    }, 80);
    return () => clearTimeout(timer);
  }, [map, points, isOpen]);
  return null;
};

export const RouteMapModal: React.FC<Props> = ({
  isOpen,
  onClose,
  days,
  intercityLegs,
  selectedDay,
  onSelectDay,
}) => {
  // Per-day inter-city leg filter: Full Route shows all legs; Day N shows ONLY legs on departure_day === N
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

  // Collect ALL 3 pin types: Spots (blue), Hotels (dark), and Restaurants/Meals (orange)
  const allPins = useMemo(() => {
    const raw: MapPin[] = [];
    const seenHotels = new Set<string>();

    for (const d of visibleDays) {
      d.spots.forEach((s, idx) => {
        if (s.latitude != null && s.longitude != null) {
          raw.push({
            key: `spot-d${d.day_index}-${idx}-${s.name}`,
            kind: "spot",
            pos: [s.latitude, s.longitude],
            title: s.name,
            subtitle:
              s.start_time && s.end_time
                ? `Day ${d.day_index} · ${s.start_time}–${s.end_time}`
                : `Day ${d.day_index}`,
            dayIndex: d.day_index,
            badgeText: selectedDay === null ? `D${d.day_index}` : `${idx + 1}`,
          });
        }
      });

      d.meals.forEach((m: any, idx) => {
        if (m.latitude != null && m.longitude != null) {
          raw.push({
            key: `meal-d${d.day_index}-${idx}-${m.name}`,
            kind: "meal",
            pos: [m.latitude, m.longitude],
            title: m.name,
            subtitle: `Day ${d.day_index} · ${m.meal_type || "Meal"}`,
            dayIndex: d.day_index,
            badgeText: "🍽",
          });
        }
      });

      if (d.hotel && d.hotel.latitude != null && d.hotel.longitude != null) {
        const hotelKey = `${d.hotel.name.toLowerCase()}-${d.hotel.latitude.toFixed(4)}`;
        if (!seenHotels.has(hotelKey)) {
          seenHotels.add(hotelKey);
          raw.push({
            key: `hotel-${hotelKey}`,
            kind: "hotel",
            pos: [d.hotel.latitude, d.hotel.longitude],
            title: d.hotel.name,
            subtitle: d.hotel.level ? `Hotel (${d.hotel.level})` : "Hotel",
            dayIndex: d.day_index,
            badgeText: "🏨",
          });
        }
      }
    }

    return spreadDuplicatePins(raw);
  }, [visibleDays, selectedDay]);

  // Solid green intra-day route ONLY between spots on the selected day
  const intraDayPath = useMemo<[number, number][]>(() => {
    if (selectedDay === null) return [];
    const daySpots = allPins.filter((p) => p.kind === "spot");
    return daySpots.length >= 2 ? daySpots.map((p) => p.pos) : [];
  }, [allPins, selectedDay]);

  const allBoundsPoints = useMemo<[number, number][]>(() => {
    const pts: [number, number][] = allPins.map((p) => p.pos);
    for (const leg of visibleLegs) {
      pts.push([leg.from_latitude!, leg.from_longitude!]);
      pts.push([leg.to_latitude!, leg.to_longitude!]);
    }
    return pts;
  }, [allPins, visibleLegs]);

  if (!isOpen) return null;

  const legStyle = (mode: string) => {
    if (mode === "flight") return { color: "#2563eb", dashArray: "8 8", weight: 2.5 };
    if (mode === "train") return { color: "#0f172a", weight: 3 };
    if (mode === "car") return { color: "#d97706", weight: 3 };
    return { color: "#0284c7", dashArray: "4 6", weight: 2.5 };
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 2000,
        background: "rgba(15, 23, 42, 0.55)",
        backdropFilter: "blur(3px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
      onClick={onClose}
    >
      {/* Centered, solid-white full-size Modal (zero bleed-through!) */}
      <div
        style={{
          width: "min(1140px, 94vw)",
          height: "min(780px, 88vh)",
          background: "#ffffff",
          borderRadius: 20,
          padding: 20,
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 24px 60px rgba(15, 23, 42, 0.30)",
          position: "relative",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Solid Modal Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <h3 style={{ margin: 0, fontSize: 19, fontWeight: 800, color: "#0f172a" }}>
              🗺️ Interactive Route Map
            </h3>
            <span
              style={{
                fontSize: 12,
                color: "#475569",
                background: "#f1f5f9",
                padding: "3px 10px",
                borderRadius: 999,
              }}
            >
              {allPins.length} pins visible
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              border: "1px solid #cbd5e1",
              background: "#f8fafc",
              color: "#0f172a",
              borderRadius: 10,
              padding: "7px 14px",
              fontWeight: 700,
              fontSize: 13,
              cursor: "pointer",
            }}
          >
            ✕ Close
          </button>
        </div>

        {/* Day / Route Filter Bar */}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
          <button
            type="button"
            onClick={() => onSelectDay(null)}
            style={{
              padding: "6px 14px",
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
                  padding: "6px 14px",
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

        {/* Full-Width Map Canvas */}
        <div style={{ flex: 1, borderRadius: 14, overflow: "hidden", border: "1px solid #e2e8f0" }}>
          <MapContainer
            center={allBoundsPoints[0] || [48.8566, 2.3522]}
            zoom={selectedDay === null ? 4 : 12}
            style={{ width: "100%", height: "100%" }}
          >
            <TileLayer
              attribution="&copy; OpenStreetMap contributors &copy; CARTO"
              url="https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png"
            />
            <MapViewportController points={allBoundsPoints} isOpen={isOpen} />

            {/* Inter-city legs (strictly filtered to selectedDay) */}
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

            {/* Solid local path between spots on the selected day */}
            {intraDayPath.length >= 2 && (
              <Polyline
                positions={intraDayPath}
                pathOptions={{ color: "#10b981", weight: 3, opacity: 0.9 }}
              />
            )}

            {/* All 3 Pin Types: Spots, Hotels, Restaurants */}
            {allPins.map((pin) => (
              <Marker
                key={pin.key}
                position={pin.pos}
                icon={makeBadgeIcon(pin.kind, pin.badgeText)}
              >
                <Popup>
                  <strong>{pin.title}</strong>
                  {pin.subtitle && <div style={{ fontSize: 12, color: "#475569" }}>{pin.subtitle}</div>}
                </Popup>
              </Marker>
            ))}
          </MapContainer>
        </div>

        {/* Legend */}
        <div
          style={{
            display: "flex",
            gap: 16,
            flexWrap: "wrap",
            fontSize: 12,
            color: "#475569",
            marginTop: 10,
          }}
        >
          <span>🔵 Spots</span>
          <span>🏨 Hotels</span>
          <span>🟠 🍽 Restaurants</span>
          <span>┄ Flight Arc (flight days only)</span>
          <span>🟢 Local Day Route</span>
        </div>
      </div>
    </div>
  );
};