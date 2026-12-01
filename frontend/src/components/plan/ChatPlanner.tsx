import { useMemo, useRef, useState, useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getChatSession, streamChatWithAgent } from "../../services/api";
import type {
  AgentChatResponse,
  AgentRunMetrics,
  ChatMessageItem,
  Itinerary,
  SseProgressEvent,
  TripSlots,
} from "../../types";
import SseProgressPanel from "./SseProgressPanel";
import type { SseStepItem } from "./SseProgressPanel";

function offsetDate(daysFromToday: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

type Props = {
  activeUserId: string | null;
  guestMemoryStrings: string[];
  chatSessionId: string | null;
  latestItinerary: Itinerary | null;
  sseSteps: SseStepItem[];
  sseStatusText: string;
  lastMetrics: AgentRunMetrics | null;
  onChatSessionChange: (sessionId: string | null) => void;
  onGenerated: (
    itinerary: Itinerary,
    metrics?: AgentRunMetrics | null,
    openResultPage?: boolean
  ) => void;
  onOpenResult: () => void;
  onUseSlotsInForm: (slots: TripSlots) => void;
  onResetProgress: () => void;
  onProgressEvent: (ev: SseProgressEvent) => void;
  onMetricsReceived: (metrics: AgentRunMetrics) => void;
  onProgressFinished: (metrics?: AgentRunMetrics | null) => void;
  onProgressError: (msg: string) => void;
};

export default function ChatPlanner({
  activeUserId,
  guestMemoryStrings,
  chatSessionId,
  latestItinerary,
  sseSteps,
  sseStatusText,
  lastMetrics,
  onChatSessionChange,
  onGenerated,
  onOpenResult,
  onUseSlotsInForm,
  onResetProgress,
  onProgressEvent,
  onMetricsReceived,
  onProgressFinished,
  onProgressError,
}: Props) {
  const [chatInput, setChatInput] = useState("");
  const [chatHistory, setChatHistory] = useState<ChatMessageItem[]>([]);
  const [chatSlots, setChatSlots] = useState<TripSlots | null>(null);
  const [missingMandatory, setMissingMandatory] = useState<string[]>([]);
  const [chatItineraryReady, setChatItineraryReady] = useState(false);
  const [isChatStreaming, setIsChatStreaming] = useState(false);

  const chatFeedRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const quickPrompts = useMemo(() => {
    const startA = offsetDate(14);
    const startB = offsetDate(21);
    const endB = offsetDate(23);
    const startC = offsetDate(10);
    const endC = offsetDate(13);
    return [
      `From Warsaw to Miami (3 days) and Los Angeles (4 days) starting ${startA}, 2 people, budget $4800`,
      `Plan 3 days in Krakow from ${startB} to ${endB}, 2 people, budget $900, love Old Town & cafes`,
      `One-way road trip from Los Angeles to San Francisco, ${startC} to ${endC}, driving by car`,
    ];
  }, []);

  useEffect(() => {
    if (!chatSessionId || chatHistory.length > 0) {
      return;
    }
    let cancelled = false;
    async function restoreChat() {
      try {
        const res = await getChatSession(chatSessionId as string);
        if (!cancelled) {
          setChatHistory(res.history);
          setChatSlots(res.extracted_slots);
          setMissingMandatory(res.missing_mandatory);
          setChatItineraryReady(Boolean(res.itinerary));
        }
      } catch {
        if (!cancelled) {
          onChatSessionChange(null);
        }
      }
    }
    void restoreChat();
    return () => {
      cancelled = true;
    };
  }, [chatSessionId, chatHistory.length, onChatSessionChange]);

  useEffect(() => {
    if (chatFeedRef.current) {
      chatFeedRef.current.scrollTop = chatFeedRef.current.scrollHeight;
    }
  }, [chatHistory, isChatStreaming, sseSteps.length, chatItineraryReady]);

  async function handleSendChat(overrideMessage?: string) {
    const raw = (overrideMessage ?? chatInput).trim();
    if (!raw || isChatStreaming) {
      return;
    }

    const optimisticMsg: ChatMessageItem = {
      role: "user",
      content: raw,
      created_at: new Date().toISOString(),
    };
    setChatHistory((prev) => [...prev, optimisticMsg]);
    if (!overrideMessage) {
      setChatInput("");
    }
    setIsChatStreaming(true);
    onResetProgress();

    const controller = new AbortController();
    abortControllerRef.current = controller;
    let streamedMetrics: AgentRunMetrics | null = null;

    try {
      const response: AgentChatResponse = await streamChatWithAgent(
        {
          message: raw,
          session_id: chatSessionId,
          user_id: activeUserId,
          guest_memories: activeUserId ? [] : guestMemoryStrings,
          current_itinerary:
            !chatSessionId && latestItinerary ? latestItinerary : undefined,
        },
        {
          onProgress: onProgressEvent,
          onMetrics: (m) => {
            streamedMetrics = m;
            onMetricsReceived(m);
          },
        },
        controller.signal
      );

      onChatSessionChange(response.session_id);
      setChatHistory(response.history);
      setChatSlots(response.extracted_slots);
      setMissingMandatory(response.missing_mandatory);
      onProgressFinished(streamedMetrics);

      if (response.itinerary) {
        setChatItineraryReady(true);
        onGenerated(response.itinerary, streamedMetrics, false);
        if (response.status === "itinerary_updated") {
          toast.success("Itinerary updated from your message!");
        } else {
          toast.success("Your itinerary is ready!");
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        onProgressError("Generation stopped by user.");
        setChatHistory((prev) => [
          ...prev,
          {
            role: "assistant",
            content: "Generation stopped. Feel free to adjust your prompt and try again.",
            created_at: new Date().toISOString(),
          },
        ]);
        return;
      }

      console.error(err);
      const msg =
        err instanceof Error
          ? err.message
          : "Chat request failed. Check backend connection.";
      onProgressError(msg);
      toast.error(msg);
      setChatHistory((prev) => [
        ...prev,
        {
          role: "assistant",
          content: `Request error: ${msg}`,
          created_at: new Date().toISOString(),
        },
      ]);
    } finally {
      abortControllerRef.current = null;
      setIsChatStreaming(false);
    }
  }

  function handleStopStreaming() {
    abortControllerRef.current?.abort();
  }

  function handleResetChat() {
    onChatSessionChange(null);
    setChatHistory([]);
    setChatSlots(null);
    setMissingMandatory([]);
    setChatItineraryReady(false);
    onResetProgress();
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span>💬 Conversational AI Travel Agent</span>
          <div className="flex flex-wrap items-center gap-2">
            {chatSlots && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isChatStreaming}
                onClick={() => onUseSlotsInForm(chatSlots)}
              >
                Edit in Form
              </Button>
            )}
            {chatItineraryReady && latestItinerary && (
              <Button type="button" size="sm" onClick={onOpenResult}>
                Open Itinerary →
              </Button>
            )}
            {chatHistory.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isChatStreaming}
                onClick={handleResetChat}
              >
                New Trip
              </Button>
            )}
          </div>
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Live Extracted Slots Bar */}
        {chatSlots && (
          <div className="flex flex-wrap gap-2 border-b pb-3">
            {chatSlots.origin && (
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                ✓ Origin: {chatSlots.origin}
              </span>
            )}
            {chatSlots.destinations.length > 0 ? (
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                ✓ Stops:{" "}
                {chatSlots.destinations
                  .map((s) => (s.days ? `${s.city} (${s.days}d)` : s.city))
                  .join(" → ")}
              </span>
            ) : chatSlots.destination ? (
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                ✓ Destination: {chatSlots.destination}
              </span>
            ) : null}

            {chatSlots.start_date && chatSlots.end_date && (
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                ✓ Dates: {chatSlots.start_date} → {chatSlots.end_date}
              </span>
            )}
            {chatSlots.intercity_transport !== "auto" && (
                <span className="rounded-full border bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                  🚆 Mode: {chatSlots.intercity_transport}
                </span>
              )}
            {chatSlots.origin && (
              <span className="rounded-full border bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                {chatSlots.return_to_origin ? "🔄 Round-trip" : "➡ One-way"}
              </span>
            )}
            {chatSlots.travelers && (
              <span className="rounded-full border bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                👥 {chatSlots.travelers} Travelers
              </span>
            )}
            {chatSlots.budget != null && (
              <span className="rounded-full border bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                💰 Budget: ${chatSlots.budget}
              </span>
            )}
            {chatSlots.pace && (
              <span className="rounded-full border bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                ⚡ Pace: {chatSlots.pace}
              </span>
            )}
            {chatSlots.hotel_level && (
              <span className="rounded-full border bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                🏨 {chatSlots.hotel_level}
              </span>
            )}
            {missingMandatory.map((field) => (
              <span
                key={field}
                className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800"
              >
                Missing: {field}
              </span>
            ))}
          </div>
        )}

        {/* Chat Messages Feed */}
        <div
          ref={chatFeedRef}
          className="flex flex-col gap-3 max-h-[460px] overflow-y-auto pr-1"
        >
          {chatHistory.length === 0 ? (
            <div className="space-y-3 rounded-xl border border-dashed bg-slate-50 p-4">
              <p className="text-sm text-slate-600">
                Tell me where you are departing from, which cities you want to visit (worldwide!), your dates, budget, or transport preferences. Try a quick example:
              </p>
              <div className="flex flex-wrap gap-2">
                {quickPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="rounded-lg border bg-white px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 hover:border-slate-300 transition"
                    onClick={() => void handleSendChat(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            chatHistory.map((item, idx) => (
              <div
                key={`${item.created_at}_${idx}`}
                className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap ${
                  item.role === "user"
                    ? "self-end rounded-br-sm bg-slate-900 text-white"
                    : "self-start rounded-bl-sm bg-slate-100 text-slate-900"
                }`}
              >
                {item.content}
              </div>
            ))
          )}

          {/* Inline Live SSE Progress inside chat feed */}
          {isChatStreaming && (
            <div className="self-start w-full max-w-[92%]">
              <SseProgressPanel
                compact
                isRunning
                steps={sseSteps}
                statusText={sseStatusText}
                metrics={lastMetrics}
                onCancel={handleStopStreaming}
              />
            </div>
          )}

          {/* Inline Itinerary Ready Callout */}
          {!isChatStreaming && chatItineraryReady && latestItinerary && (
            <div className="self-start w-full max-w-[92%] rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-bold uppercase tracking-wide text-emerald-800">
                  Itinerary Ready
                </div>
                <div className="text-sm font-bold text-slate-900">
                  {latestItinerary.origin
                    ? `${latestItinerary.origin} → ${latestItinerary.destination}`
                    : latestItinerary.destination}
                </div>
                <div className="text-xs text-slate-600">
                  {latestItinerary.days.length} days · Est. $
                  {latestItinerary.estimated_budget.toFixed(0)}
                </div>
              </div>
              <Button type="button" size="sm" onClick={onOpenResult}>
                View Full Itinerary &amp; Map →
              </Button>
            </div>
          )}
        </div>

        {/* Chat Input Row */}
        <div className="flex gap-2">
          <Input
            value={chatInput}
            disabled={isChatStreaming}
            onChange={(e) => setChatInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSendChat();
              }
            }}
            placeholder="e.g., '2 weeks from Warsaw to Miami (4 days) and LA (5 days)' or 'Make Day 2 more relaxed'"
          />
          {isChatStreaming ? (
            <Button type="button" variant="outline" onClick={handleStopStreaming}>
              Stop
            </Button>
          ) : (
            <Button
              type="button"
              disabled={!chatInput.trim()}
              onClick={() => void handleSendChat()}
            >
              Send
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
