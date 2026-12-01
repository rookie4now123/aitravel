import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Itinerary, WeatherForecastResponse } from "../../types";
import {
  computeDayBudgets,
  findDayWeather,
  formatShortDate,
  googleMapsLink,
} from "../../utils/tripFormatters";

type Props = {
  itinerary: Itinerary;
  weatherByCity: Record<string, WeatherForecastResponse>;
  selectedMapDay: number | "all";
  focusableDays: Set<number>;
  onFocusDayOnMap: (dayIndex: number) => void;
};

function SpotImage({ src, alt }: { src: string; alt: string }) {
  const [hidden, setHidden] = useState(false);
  if (hidden) {
    return null;
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setHidden(true)}
      className="w-full max-h-48 object-cover rounded-lg border"
    />
  );
}

export default function DailyItinerarySection({
  itinerary,
  weatherByCity,
  selectedMapDay,
  focusableDays,
  onFocusDayOnMap,
}: Props) {
  const [expandedDays, setExpandedDays] = useState<Set<number>>(
    () =>
      new Set(
        itinerary.days.filter((d) => d.day_index <= 2).map((d) => d.day_index)
      )
  );

  useEffect(() => {
    setExpandedDays(
      new Set(
        itinerary.days.filter((d) => d.day_index <= 2).map((d) => d.day_index)
      )
    );
  }, [itinerary.trip_id]);

  const dayTotalsMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const row of computeDayBudgets(itinerary)) {
      map.set(row.key, row.total);
    }
    return map;
  }, [itinerary]);

  const allExpanded =
    itinerary.days.length > 0 &&
    itinerary.days.every((d) => expandedDays.has(d.day_index));

  function toggleDay(dayIndex: number) {
    setExpandedDays((prev) => {
      const next = new Set(prev);
      if (next.has(dayIndex)) {
        next.delete(dayIndex);
      } else {
        next.add(dayIndex);
      }
      return next;
    });
  }

  function toggleAll() {
    if (allExpanded) {
      setExpandedDays(new Set());
    } else {
      setExpandedDays(new Set(itinerary.days.map((d) => d.day_index)));
    }
  }

  const fallbackCity = itinerary.destinations[0] || itinerary.destination;

  return (
    <Card id="sec-daily">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span>📅 Daily Itinerary</span>
          <Button type="button" size="sm" variant="outline" onClick={toggleAll}>
            {allExpanded ? "Collapse All" : "Expand All"}
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {itinerary.days.map((day) => {
          const isOpen = expandedDays.has(day.day_index);
          const isFocused = selectedMapDay === day.day_index;
          const dayWeather = findDayWeather(
            weatherByCity,
            day.city,
            day.date,
            fallbackCity
          );
          const dayTotal = dayTotalsMap.get(day.day_index) ?? 0;

          return (
            <div
              key={day.day_index}
              className={`border rounded-xl bg-white transition ${
                isFocused
                  ? "border-blue-400 ring-1 ring-blue-200"
                  : "border-slate-200"
              }`}
            >
              {/* Accessible non-nested header bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3.5">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggleDay(day.day_index)}
                  className="flex flex-wrap items-center gap-2 text-left flex-1 min-w-[200px]"
                >
                  <span className="text-xs text-slate-400 w-3">
                    {isOpen ? "▾" : "▸"}
                  </span>
                  <span className="rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-bold text-white">
                    Day {day.day_index}
                  </span>
                  {day.city && (
                    <span className="rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                      {day.city}
                    </span>
                  )}
                  <span className="font-semibold text-slate-900">
                    {day.theme || "Daily Exploration"}
                  </span>
                </button>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {dayWeather && (
                    <span
                      title={`Weather in ${day.city || fallbackCity}`}
                      className="rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] font-medium text-sky-800"
                    >
                      {dayWeather.day_weather || "Weather"} ·{" "}
                      {dayWeather.day_temp || "-"}°/{dayWeather.night_temp || "-"}°
                    </span>
                  )}
                  {dayTotal > 0 && (
                    <span className="rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                      ~${dayTotal.toFixed(0)}
                    </span>
                  )}
                  <span className="text-slate-500">
                    {day.date || formatShortDate(day.date)}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant={isFocused ? "default" : "outline"}
                    disabled={!focusableDays.has(day.day_index)}
                    title={
                      !focusableDays.has(day.day_index)
                        ? "No map coordinates for this day"
                        : isFocused
                          ? "Click to show full route"
                          : `Zoom map to Day ${day.day_index}`
                    }
                    className="h-7 px-2.5 text-[11px]"
                    onClick={() => onFocusDayOnMap(day.day_index)}
                  >
                    {isFocused ? "Focused ✓" : "Focus Map"}
                  </Button>
                </div>
              </div>

              {isOpen && (
                <div className="px-4 pb-4 pt-1 border-t border-slate-100 space-y-3 text-sm">
                  {/* Spots */}
                  {day.spots.map((spot, idx) => (
                    <div
                      key={`${day.day_index}-spot-${idx}`}
                      className="rounded-lg border border-slate-100 bg-slate-50 p-3 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong>
                            📍 {spot.name}
                            {spot.start_time && spot.end_time
                              ? ` (${spot.start_time} – ${spot.end_time})`
                              : ""}
                          </strong>
                          {(spot.estimated_cost ?? 0) > 0 && (
                            <span className="rounded bg-white border px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
                              ${spot.estimated_cost?.toFixed(0)}
                            </span>
                          )}
                        </div>
                        <a
                          href={googleMapsLink(
                            `${spot.name} ${spot.address || day.city || itinerary.destination}`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-semibold text-blue-700 hover:underline"
                        >
                          Google Maps ↗
                        </a>
                      </div>

                      {spot.image_url && (
                        <SpotImage src={spot.image_url} alt={spot.name} />
                      )}
                      {spot.address && (
                        <div className="text-xs text-slate-500">
                          Address: {spot.address}
                        </div>
                      )}
                      {spot.description && (
                        <p className="text-xs text-slate-700">
                          {spot.description}
                        </p>
                      )}
                    </div>
                  ))}

                  {/* Meals */}
                  {day.meals.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        🍽️ Meals
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {day.meals.map((m, idx) => (
                          <div
                            key={`${day.day_index}-meal-${idx}`}
                            className="rounded-lg border border-amber-100 bg-amber-50/50 px-3 py-2 flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900">
                                {m.name}
                              </div>
                              <div className="text-[11px] text-slate-600">
                                {m.meal_type}
                                {m.notes ? ` · ${m.notes}` : ""}
                              </div>
                            </div>
                            <div className="shrink-0 flex flex-col items-end gap-1">
                              {(m.estimated_cost ?? 0) > 0 && (
                                <span className="text-[11px] font-semibold text-slate-700">
                                  ${m.estimated_cost?.toFixed(0)}
                                </span>
                              )}
                              <a
                                href={googleMapsLink(
                                  `${m.name} ${day.city || itinerary.destination}`
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[11px] font-semibold text-blue-700 hover:underline"
                              >
                                Map ↗
                              </a>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Hotel */}
                  {day.hotel && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          🏨 {day.hotel.name}
                          {day.hotel.level ? ` (${day.hotel.level})` : ""}
                        </div>
                        {day.hotel.address && (
                          <div className="text-[11px] text-slate-500">
                            {day.hotel.address}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        {(day.hotel.estimated_cost ?? 0) > 0 && (
                          <span className="font-semibold text-slate-700">
                            ${day.hotel.estimated_cost?.toFixed(0)}/night
                          </span>
                        )}
                        <a
                          href={googleMapsLink(
                            `${day.hotel.name} ${day.hotel.address || day.city || itinerary.destination}`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-blue-700 hover:underline"
                        >
                          Map ↗
                        </a>
                      </div>
                    </div>
                  )}

                  {/* Local Transport */}
                  {day.transport.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                      <strong className="text-slate-800">🚇 Transit:</strong>
                      {day.transport.map((t, idx) => (
                        <span
                          key={`${day.day_index}-tr-${idx}`}
                          className="rounded-md border bg-slate-50 px-2 py-0.5 text-[11px]"
                        >
                          {t.distance_km != null
                            ? `${t.mode} (${t.distance_km.toFixed(1)} km / ${t.estimated_minutes ?? 0} min)`
                            : `${t.mode}${t.duration ? ` (${t.duration})` : ""}`}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Notes */}
                  {day.notes.length > 0 && (
                    <div className="rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs text-slate-600">
                      <strong>📝 Notes:</strong> {day.notes.join(" | ")}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
