import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { TravelLeg } from "../../types";
import { MODE_BADGE } from "../../utils/tripFormatters";

type Props = {
  legs: TravelLeg[];
};

export default function IntercityLegsSection({ legs }: Props) {
  if (legs.length === 0) {
    return null;
  }

  return (
    <Card id="sec-legs">
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          <span>🛫 Door-to-Door Inter-City Travel Legs</span>
          <span className="text-xs font-normal text-slate-500">
            {legs.length} leg(s)
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {legs.map((leg, idx) => {
          const meta =
            (leg.mode
              ? MODE_BADGE[leg.mode.toLowerCase()]
              : undefined) ?? MODE_BADGE.flight;
          return (
            <div
              key={`${leg.from_city}-${leg.to_city}-${idx}`}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col gap-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${meta.style}`}
                  >
                    {meta.emoji} {meta.label}
                  </span>
                  <span className="font-bold text-slate-900">
                    {leg.from_city} → {leg.to_city}
                  </span>
                  {leg.departure_day != null && (
                    <span className="rounded-full bg-slate-900 text-white px-2.5 py-0.5 text-[11px] font-semibold">
                      Day {leg.departure_day}
                    </span>
                  )}
                </div>
                <div className="text-sm font-bold text-blue-700">
                  ${leg.estimated_cost.toFixed(0)} group est.
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <div className="flex flex-wrap gap-3">
                  {leg.estimated_distance_km != null && (
                    <span>
                      Distance: ~{leg.estimated_distance_km.toFixed(0)} km
                    </span>
                  )}
                  {leg.estimated_duration_hours != null && (
                    <span>
                      Duration: ~{leg.estimated_duration_hours.toFixed(1)} h
                    </span>
                  )}
                </div>
                {leg.booking_url && (
                  <a
                    href={leg.booking_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-blue-700 hover:underline"
                  >
                    Check Live Schedule &amp; Fares ↗
                  </a>
                )}
              </div>

              {leg.notes && (
                <p className="text-xs text-slate-600 bg-white rounded-lg border border-slate-200 px-3 py-2">
                  {leg.notes}
                </p>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
