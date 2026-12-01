import { Button } from "@/components/ui/button";
import type { AgentRunMetrics, SseProgressEvent } from "../../types";

export type SseStepItem = {
  id: string;
  stage: string;
  tool?: string;
  message: string;
  status: "running" | "done" | "warn";
  durationMs?: number;
};

export function applySseProgressEvent(
  prev: SseStepItem[],
  ev: SseProgressEvent
): SseStepItem[] {
  const next = [...prev];
  if (ev.stage === "tool_end" && ev.tool) {
    for (let i = next.length - 1; i >= 0; i -= 1) {
      if (
        next[i].stage === "tool_start" &&
        next[i].tool === ev.tool &&
        next[i].status === "running"
      ) {
        next[i] = {
          ...next[i],
          message: ev.message,
          status: ev.ok === false ? "warn" : "done",
          durationMs: ev.duration_ms,
        };
        return next;
      }
    }
  }

  const updated = next.map((item) =>
    item.status === "running" && item.stage !== "tool_start"
      ? { ...item, status: "done" as const }
      : item
  );

  const itemStatus: SseStepItem["status"] =
    ev.stage === "critic_result" || ev.stage === "fallback"
      ? ev.passed === false
        ? "warn"
        : "done"
      : ev.stage === "revision"
        ? "warn"
        : "running";

  updated.push({
    id: `${Date.now()}_${updated.length}`,
    stage: ev.stage,
    tool: ev.tool,
    message: ev.message,
    status: itemStatus,
    durationMs: ev.duration_ms,
  });
  return updated;
}

type Props = {
  steps: SseStepItem[];
  statusText: string;
  metrics: AgentRunMetrics | null;
  isRunning?: boolean;
  compact?: boolean;
  onCancel?: () => void;
};

export default function SseProgressPanel({
  steps,
  statusText,
  metrics,
  isRunning = false,
  compact = false,
  onCancel,
}: Props) {
  if (steps.length === 0 && !statusText) {
    return null;
  }

  return (
    <div
      className={`rounded-xl border border-slate-200 bg-slate-50 ${
        compact ? "p-3 space-y-2" : "p-4 space-y-3"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-800">
        <span className="flex items-center gap-1.5">
          <span
            className={`inline-block h-2 w-2 rounded-full ${
              isRunning ? "bg-blue-600 animate-pulse" : "bg-emerald-600"
            }`}
          />
          ⚡ Live Agent Execution
        </span>
        <div className="flex items-center gap-2">
          <span className="font-normal text-slate-500">{statusText}</span>
          {isRunning && onCancel && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 px-2 text-[11px]"
              onClick={onCancel}
            >
              Stop
            </Button>
          )}
        </div>
      </div>

      {steps.length > 0 && (
        <ul className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
          {steps.map((step) => (
            <li
              key={step.id}
              className={`flex items-center justify-between gap-3 rounded-lg border px-2.5 py-1.5 text-xs ${
                step.status === "done"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                  : step.status === "warn"
                    ? "border-amber-200 bg-amber-50 text-amber-900"
                    : "border-blue-200 bg-blue-50 text-blue-900"
              }`}
            >
              <span className="break-words">
                {step.status === "done"
                  ? "✅"
                  : step.status === "warn"
                    ? "⚠️"
                    : "⏳"}{" "}
                {step.message}
              </span>
              {step.durationMs != null && (
                <span className="shrink-0 font-mono text-[11px] text-slate-500">
                  {step.durationMs} ms
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {metrics && (
        <div className="text-[11px] text-slate-500 font-mono">
          Run: {metrics.run_id} · LLM Calls: {metrics.llm_call_count} · Tools:{" "}
          {metrics.tool_call_count} · Revision:{" "}
          {metrics.revision_triggered ? "Yes" : "No"}
        </div>
      )}
    </div>
  );
}
