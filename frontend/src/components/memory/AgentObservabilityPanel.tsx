import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getAgentMetrics } from "../../services/api";
import type { AgentObservabilitySummary } from "../../types";

const EXPECTED_TOOLS = [
  "fetch_weather_forecast",
  "search_local_guide",
  "fetch_wikivoyage_guide",
  "search_places",
  "plan_intercity_route",
];

type Props = {
  active: boolean;
};

export default function AgentObservabilityPanel({ active }: Props) {
  const [metrics, setMetrics] = useState<AgentObservabilitySummary | null>(
    null
  );
  const [metricsLoading, setMetricsLoading] = useState(false);

  async function loadMetrics() {
    setMetricsLoading(true);
    try {
      const data = await getAgentMetrics(20);
      setMetrics(data);
    } catch (error) {
      console.error(error);
      toast.error("Failed to fetch agent metrics.");
    } finally {
      setMetricsLoading(false);
    }
  }

  useEffect(() => {
    if (active) {
      void loadMetrics();
    }
  }, [active]);

  const toolNames = Array.from(
    new Set([
      ...EXPECTED_TOOLS,
      ...(metrics ? Object.keys(metrics.tool_usage_counts) : []),
    ])
  );
  const maxToolCount = Math.max(
    1,
    ...toolNames.map((name) => (metrics ? metrics.tool_usage_counts[name] ?? 0 : 0))
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span>Agent Observability Dashboard</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={metricsLoading}
            onClick={loadMetrics}
          >
            {metricsLoading ? "Refreshing..." : "Refresh Metrics"}
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="rounded-xl border bg-slate-50 p-4 text-center">
            <div className="text-xs text-slate-500">Total Agent Runs</div>
            <div className="text-xl font-extrabold mt-1">
              {metrics?.total_runs_recorded ?? 0}
            </div>
          </div>
          <div className="rounded-xl border bg-slate-50 p-4 text-center">
            <div className="text-xs text-slate-500">Avg Latency</div>
            <div className="text-xl font-extrabold mt-1">
              {metrics
                ? `${(metrics.avg_latency_ms / 1000).toFixed(1)} s`
                : "0.0 s"}
            </div>
          </div>
          <div className="rounded-xl border bg-slate-50 p-4 text-center">
            <div className="text-xs text-slate-500">Total Tokens</div>
            <div className="text-xl font-extrabold mt-1">
              {(metrics?.total_tokens ?? 0).toLocaleString()}
            </div>
          </div>
          <div className="rounded-xl border bg-slate-50 p-4 text-center">
            <div className="text-xs text-slate-500">Est. Total Cost</div>
            <div className="text-xl font-extrabold mt-1 text-emerald-700">
              ${(metrics?.total_estimated_cost_usd ?? 0).toFixed(4)}
            </div>
          </div>
        </div>

        <div>
          <h4 className="text-sm font-semibold mb-3">5-Tool Usage Breakdown</h4>
          <div className="space-y-2.5">
            {toolNames.map((toolName) => {
              const count = metrics ? metrics.tool_usage_counts[toolName] ?? 0 : 0;
              const widthPct =
                count > 0
                  ? Math.max(8, Math.round((count / maxToolCount) * 100))
                  : 0;
              return (
                <div
                  key={toolName}
                  className="grid grid-cols-[190px_1fr_40px] items-center gap-3 text-xs"
                >
                  <code className="truncate font-mono text-slate-700">
                    {toolName}
                  </code>
                  <div className="h-2.5 rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-slate-900 transition-all"
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                  <strong className="text-right">{count}</strong>
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <h4 className="text-sm font-semibold mb-3">Recent Agent Runs</h4>
          {!metrics || metrics.recent_runs.length === 0 ? (
            <div className="rounded-lg border border-dashed p-4 text-sm text-slate-500">
              No agent runs recorded in this server session yet. Generate a trip
              or chat with the AI Agent on the Plan Trip page!
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b text-slate-500 uppercase">
                    <th className="py-2 pr-3">Run ID</th>
                    <th className="py-2 pr-3">Route / Destination</th>
                    <th className="py-2 pr-3">Endpoint</th>
                    <th className="py-2 pr-3">Duration</th>
                    <th className="py-2 pr-3">LLM</th>
                    <th className="py-2 pr-3">Tools</th>
                    <th className="py-2 pr-3">Tokens</th>
                    <th className="py-2 pr-3">Est. Cost</th>
                    <th className="py-2">Critic</th>
                  </tr>
                </thead>
                <tbody>
                  {metrics.recent_runs.map((run) => (
                    <tr key={run.run_id} className="border-b last:border-b-0">
                      <td className="py-2.5 pr-3 font-mono">{run.run_id}</td>
                      <td className="py-2.5 pr-3 font-semibold">
                        {run.destination || "-"}
                      </td>
                      <td className="py-2.5 pr-3 font-mono">{run.endpoint}</td>
                      <td className="py-2.5 pr-3">
                        {run.total_duration_ms.toLocaleString()} ms
                      </td>
                      <td className="py-2.5 pr-3">{run.llm_call_count}</td>
                      <td className="py-2.5 pr-3">{run.tool_call_count}</td>
                      <td className="py-2.5 pr-3">
                        {run.total_tokens.toLocaleString()}
                      </td>
                      <td className="py-2.5 pr-3">
                        ${run.estimated_cost_usd.toFixed(5)}
                      </td>
                      <td className="py-2.5">
                        {run.revision_triggered ? (
                          <span className="rounded bg-amber-50 px-2 py-0.5 font-semibold text-amber-800 border border-amber-200">
                            Revised
                          </span>
                        ) : run.critic_passed === false ? (
                          <span className="rounded bg-red-50 px-2 py-0.5 font-semibold text-red-700 border border-red-200">
                            Flagged
                          </span>
                        ) : run.critic_passed === true ? (
                          <span className="rounded bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 border border-emerald-200">
                            Passed
                          </span>
                        ) : (
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-600">
                            N/A
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
