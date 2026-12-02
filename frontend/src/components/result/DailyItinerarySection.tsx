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
      className="w-full max-h-48 object-cover rounded-xl border border-[var(--miro-hairline-soft)]"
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
    <Card id="sec-daily" className="border-[var(--miro-hairline)]">
      <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span>📅 Daily Itinerary</span>
          <Button type="button" size="sm" variant="outline" onClick={toggleAll}>
            {allExpanded ? "Collapse All" : "Expand All"}
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 pt-5">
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
              className={`border rounded-2xl bg-[var(--miro-canvas)] transition ${
                isFocused
                  ? "border-2 border-[var(--miro-blue)] bg-[var(--miro-surface-featured)]/30"
                  : "border-[var(--miro-hairline)]"
              }`}
            >
              {/* Accessible non-nested header bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-4">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggleDay(day.day_index)}
                  className="flex flex-wrap items-center gap-2 text-left flex-1 min-w-[200px] cursor-pointer"
                >
                  <span className="text-xs text-[var(--miro-steel)] w-3">
                    {isOpen ? "▾" : "▸"}
                  </span>
                  <span className="rounded-full bg-[var(--miro-primary)] px-2.5 py-0.5 text-xs font-semibold text-[var(--miro-on-primary)]">
                    Day {day.day_index}
                  </span>
                  {day.city && (
                    <span className="rounded-full bg-[var(--miro-teal-light)] px-2.5 py-0.5 text-xs font-semibold text-[var(--miro-moss-dark)]">
                      {day.city}
                    </span>
                  )}
                  <span className="font-medium text-[var(--miro-ink-deep)]">
                    {day.theme || "Daily Exploration"}
                  </span>
                </button>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {dayWeather && (
                    <span
                      title={`Weather in ${day.city || fallbackCity}`}
                      className="rounded-full bg-[var(--miro-surface-featured)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--miro-blue)]"
                    >
                      {dayWeather.day_weather || "Weather"} ·{" "}
                      {dayWeather.day_temp || "-"}°/{dayWeather.night_temp || "-"}°
                    </span>
                  )}
                  {dayTotal > 0 && (
                    <span className="rounded-full bg-[var(--miro-surface-yellow)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--miro-yellow-dark)]">
                      ~${dayTotal.toFixed(0)}
                    </span>
                  )}
                  <span className="text-[var(--miro-slate)]">
                    {day.date || formatShortDate(day.date)}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant={isFocused ? "blue" : "outline"}
                    disabled={!focusableDays.has(day.day_index)}
                    title={
                      !focusableDays.has(day.day_index)
                        ? "No map coordinates for this day"
                        : isFocused
                          ? "Click to show full route"
                          : `Zoom map to Day ${day.day_index}`
                    }
                    className="h-7 px-3 text-[11px]"
                    onClick={() => onFocusDayOnMap(day.day_index)}
                  >
                    {isFocused ? "Focused ✓" : "Focus Map"}
                  </Button>
                </div>
              </div>

              {isOpen && (
                <div className="px-4 pb-4 pt-3 border-t border-[var(--miro-hairline-soft)] space-y-3 text-sm">
                  {/* Spots */}
                  {day.spots.map((spot, idx) => (
                    <div
                      key={`${day.day_index}-spot-${idx}`}
                      className="rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)] p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="font-medium text-[var(--miro-ink-deep)]">
                            📍 {spot.name}
                            {spot.start_time && spot.end_time
                              ? ` (${spot.start_time} – ${spot.end_time})`
                              : ""}
                          </strong>
                          {(spot.estimated_cost ?? 0) > 0 && (
                            <span className="rounded-full bg-[var(--miro-surface-yellow)] px-2 py-0.5 text-[11px] font-semibold text-[var(--miro-yellow-dark)]">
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
                          className="text-xs font-medium text-[var(--miro-blue)] hover:underline"
                        >
                          Google Maps ↗
                        </a>
                      </div>

                      {spot.image_url && (
                        <SpotImage src={spot.image_url} alt={spot.name} />
                      )}
                      {spot.address && (
                        <div className="text-xs text-[var(--miro-slate)]">
                          Address: {spot.address}
                        </div>
                      )}
                      {spot.description && (
                        <p className="text-xs text-[var(--miro-ink)]/85 leading-relaxed">
                          {spot.description}
                        </p>
                      )}
                    </div>
                  ))}

                  {/* Meals */}
                  {day.meals.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.5px] text-[var(--miro-steel)]">
                        🍽️ Meals
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {day.meals.map((m, idx) => (
                          <div
                            key={`${day.day_index}-meal-${idx}`}
                            className="rounded-xl border border-[#f5cfa8]/60 bg-[var(--miro-orange-light)] px-3.5 py-2.5 flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[var(--miro-ink)]">
                                {m.name}
                              </div>
                              <div className="text-[11px] text-[var(--miro-orange-dark)]">
                                {m.meal_type}
                                {m.notes ? ` · ${m.notes}` : ""}
                              </div>
                            </div>
                            <div className="shrink-0 flex flex-col items-end gap-1">
                              {(m.estimated_cost ?? 0) > 0 && (
                                <span className="text-[11px] font-semibold text-[var(--miro-orange-dark)]">
                                  ${m.estimated_cost?.toFixed(0)}
                                </span>
                              )}
                              <a
                                href={googleMapsLink(
                                  `${m.name} ${day.city || itinerary.destination}`
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[11px] font-medium text-[var(--miro-blue)] hover:underline"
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
                    <div className="rounded-xl border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-[var(--miro-ink)]">
                          🏨 {day.hotel.name}
                          {day.hotel.level ? ` (${day.hotel.level})` : ""}
                        </div>
                        {day.hotel.address && (
                          <div className="text-[11px] text-[var(--miro-slate)]">
                            {day.hotel.address}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        {(day.hotel.estimated_cost ?? 0) > 0 && (
                          <span className="font-semibold text-[var(--miro-ink)]">
                            ${day.hotel.estimated_cost?.toFixed(0)}/night
                          </span>
                        )}
                        <a
                          href={googleMapsLink(
                            `${day.hotel.name} ${day.hotel.address || day.city || itinerary.destination}`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-[var(--miro-blue)] hover:underline"
                        >
                          Map ↗
                        </a>
                      </div>
                    </div>
                  )}

                  {/* Local Transport */}
                  {day.transport.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--miro-slate)]">
                      <strong className="font-medium text-[var(--miro-ink)]">
                        🚇 Transit:
                      </strong>
                      {day.transport.map((t, idx) => (
                        <span
                          key={`${day.day_index}-tr-${idx}`}
                          className="rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-2.5 py-0.5 text-[11px]"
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
                    <div className="rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface-yellow)] px-3.5 py-2.5 text-xs text-[var(--miro-yellow-dark)]">
                      <strong className="font-semibold">📝 Notes:</strong>{" "}
                      {day.notes.join(" | ")}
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
