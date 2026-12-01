import { useMemo, useState } from "react";
import { toast } from "sonner";
import ChatPlanner from "../components/plan/ChatPlanner";
import MultiCityForm from "../components/plan/MultiCityForm";
import SseProgressPanel, {
  applySseProgressEvent,
} from "../components/plan/SseProgressPanel";
import type { SseStepItem } from "../components/plan/SseProgressPanel";
import { formatGuestMemoriesForApi } from "../services/api";
import type {
  AgentRunMetrics,
  GuestMemoryItem,
  Itinerary,
  SseProgressEvent,
  TripSlots,
} from "../types";

type Props = {
  activeUserId: string | null;
  guestMemories: GuestMemoryItem[];
  chatSessionId: string | null;
  latestItinerary: Itinerary | null;
  onChatSessionChange: (sessionId: string | null) => void;
  onGenerated: (
    itinerary: Itinerary,
    metrics?: AgentRunMetrics | null,
    openResultPage?: boolean
  ) => void;
  onOpenResult: () => void;
};

export default function Home({
  activeUserId,
  guestMemories,
  chatSessionId,
  latestItinerary,
  onChatSessionChange,
  onGenerated,
  onOpenResult,
}: Props) {
  const [planMode, setPlanMode] = useState<"chat" | "form">("chat");
  const [importedSlots, setImportedSlots] = useState<TripSlots | null>(null);

  const [sseSteps, setSseSteps] = useState<SseStepItem[]>([]);
  const [sseStatusText, setSseStatusText] = useState("");
  const [lastMetrics, setLastMetrics] = useState<AgentRunMetrics | null>(null);

  const guestMemoryStrings = useMemo(
    () => formatGuestMemoriesForApi(guestMemories),
    [guestMemories]
  );

  function resetProgress() {
    setSseSteps([]);
    setSseStatusText("Streaming live SSE agent progress...");
    setLastMetrics(null);
  }

  function clearProgress() {
    setSseSteps([]);
    setSseStatusText("");
    setLastMetrics(null);
  }

  function handleProgressEvent(ev: SseProgressEvent) {
    setSseSteps((prev) => applySseProgressEvent(prev, ev));
  }

  function handleProgressFinished(metrics?: AgentRunMetrics | null) {
    setSseSteps((prev) =>
      prev.map((item) =>
        item.status === "running" ? { ...item, status: "done" } : item
      )
    );
    if (metrics) {
      setLastMetrics(metrics);
      setSseStatusText(
        `Completed in ${(metrics.total_duration_ms / 1000).toFixed(1)}s · ${metrics.total_tokens.toLocaleString()} tokens · $${metrics.estimated_cost_usd.toFixed(5)}`
      );
    } else {
      setSseStatusText("Completed");
    }
  }

  function handleProgressError(msg: string) {
    setSseSteps((prev) =>
      prev.map((item) =>
        item.status === "running" ? { ...item, status: "warn" } : item
      )
    );
    setSseStatusText(msg);
  }

  function handleUseSlotsInForm(slots: TripSlots) {
    setImportedSlots({ ...slots });
    setPlanMode("form");
    toast.success("Copied chat trip details into the Multi-City Form.");
  }

  return (
    <div className="space-y-5">
      {/* Mode Switcher & Identity Status Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl bg-slate-200 p-1">
          <button
            type="button"
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              planMode === "chat"
                ? "bg-white text-slate-900 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
            onClick={() => setPlanMode("chat")}
          >
            💬 Chat with AI Agent
          </button>
          <button
            type="button"
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              planMode === "form"
                ? "bg-white text-slate-900 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
            onClick={() => setPlanMode("form")}
          >
            📋 Multi-City Form
          </button>
        </div>

        <div className="text-xs text-slate-600">
          {activeUserId ? (
            <span>
              Signed in as <strong>{activeUserId}</strong> (SQLite memory active)
            </span>
          ) : (
            <span>
              Visitor Mode · <strong>{guestMemories.length}</strong> browser-local
              preferences attached
            </span>
          )}
        </div>
      </div>

      {planMode === "chat" ? (
        <ChatPlanner
          activeUserId={activeUserId}
          guestMemoryStrings={guestMemoryStrings}
          chatSessionId={chatSessionId}
          latestItinerary={latestItinerary}
          sseSteps={sseSteps}
          sseStatusText={sseStatusText}
          lastMetrics={lastMetrics}
          onChatSessionChange={onChatSessionChange}
          onGenerated={onGenerated}
          onOpenResult={onOpenResult}
          onUseSlotsInForm={handleUseSlotsInForm}
          onResetProgress={resetProgress}
          onProgressEvent={handleProgressEvent}
          onMetricsReceived={setLastMetrics}
          onProgressFinished={handleProgressFinished}
          onProgressError={handleProgressError}
        />
      ) : (
        <>
          <MultiCityForm
            activeUserId={activeUserId}
            guestMemoryStrings={guestMemoryStrings}
            importedSlots={importedSlots}
            onGenerated={onGenerated}
            onResetProgress={clearProgress}
            onProgressEvent={handleProgressEvent}
            onMetricsReceived={setLastMetrics}
            onProgressFinished={handleProgressFinished}
            onProgressError={handleProgressError}
            onStatusText={setSseStatusText}
          />
          <SseProgressPanel
            steps={sseSteps}
            statusText={sseStatusText}
            metrics={lastMetrics}
          />
        </>
      )}
    </div>
  );
}
