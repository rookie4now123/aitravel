import { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { AgentRunMetrics, Itinerary } from "../../types";
import {
  TECHNICAL_NOTE_PREFIXES,
  extractTrustSignals,
} from "../../utils/tripFormatters";

type Props = {
  itinerary: Itinerary;
  latestRunMetrics: AgentRunMetrics | null;
};

export default function ResultOverview({ itinerary, latestRunMetrics }: Props) {
  const displayTips = useMemo(
    () =>
      Array.from(
        new Set(
          itinerary.tips
            .map((t) => t.trim())
            .filter(Boolean)
            .filter(
              (t) =>
                !TECHNICAL_NOTE_PREFIXES.some((prefix) => t.includes(prefix))
            )
        )
      ),
    [itinerary.tips]
  );

  const trustSignals = useMemo(
    () => extractTrustSignals(itinerary, latestRunMetrics),
    [itinerary, latestRunMetrics]
  );

  return (
    <Card id="sec-overview">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span>
            {itinerary.origin
              ? `${itinerary.origin} → ${itinerary.destination}`
              : itinerary.destination}{" "}
            Travel Plan
          </span>
          <code className="text-xs font-normal text-slate-500">
            {itinerary.trip_id}
          </code>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-3 text-sm text-slate-700">
          <span>
            <strong>Dates:</strong> {itinerary.days[0]?.date || "TBA"} to{" "}
            {itinerary.days[itinerary.days.length - 1]?.date || "TBA"} (
            {itinerary.days.length} days)
          </span>
          {itinerary.origin && (
            <span>
              · <strong>Origin:</strong> {itinerary.origin}
            </span>
          )}
          {itinerary.destinations.length > 1 && (
            <span>
              · <strong>Stops:</strong> {itinerary.destinations.join(" → ")}
            </span>
          )}
        </div>

        <p className="text-sm text-slate-700 leading-relaxed">
          {itinerary.summary}
        </p>

        {displayTips.length > 0 && (
          <div>
            <h4 className="text-sm font-semibold mb-1.5">Travel Tips</h4>
            <ul className="list-disc list-inside space-y-1 text-sm text-slate-600">
              {displayTips.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          </div>
        )}

        {itinerary.packing_tips.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
            <h4 className="text-sm font-semibold text-amber-900 mb-1.5">
              🧳 Multi-Climate Packing &amp; Preparation Tips
            </h4>
            <ul className="list-disc list-inside space-y-1 text-xs text-amber-900">
              {itinerary.packing_tips.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          </div>
        )}

        {(trustSignals.badges.length > 0 ||
          trustSignals.criticText ||
          trustSignals.metricText) && (
          <div className="flex flex-wrap gap-2 pt-3 border-t">
            {trustSignals.badges.map((badge) => (
              <span
                key={badge}
                className="rounded-md bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-700"
              >
                {badge}
              </span>
            ))}
            {trustSignals.criticText && (
              <span className="rounded-md bg-blue-50 border border-blue-200 px-2.5 py-1 text-xs font-semibold text-blue-700">
                ✅ Critic: {trustSignals.criticText}
              </span>
            )}
            {trustSignals.metricText && (
              <span className="rounded-md bg-slate-100 border border-slate-200 px-2.5 py-1 text-xs font-mono text-slate-700">
                {trustSignals.metricText}
              </span>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
