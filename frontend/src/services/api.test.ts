// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatGuestMemoriesForApi,
  readGuestMemories,
  readStoredUserId,
  streamChatWithAgent,
  writeGuestMemories,
  writeStoredUserId,
} from "./api";
import type { AgentChatResponse, AgentRunMetrics, SseProgressEvent } from "../types";

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("Visitor memory & account storage", () => {
  it("normalizes, caps at 15 items / 300 chars, and persists guest_memories locally", () => {
    const oversized = Array.from({ length: 18 }, (_, idx) => ({
      id: `m_${idx}`,
      category: "preference" as const,
      content: idx === 0 ? `  ${"a".repeat(340)}  ` : `pref_${idx}`,
    }));

    const written = writeGuestMemories(oversized);
    expect(written).toHaveLength(15);
    expect(written[0].content).toHaveLength(300);

    const readBack = readGuestMemories();
    expect(readBack).toHaveLength(15);

    const formatted = formatGuestMemoriesForApi(readBack);
    expect(formatted[0]).toMatch(/^\[preference\] a+/);
    expect(formatted[0].length).toBeLessThanOrEqual(300);
  });

  it("toggles between Visitor mode (null) and Member user_id cleanly", () => {
    expect(readStoredUserId()).toBeNull();
    writeStoredUserId("alex");
    expect(readStoredUserId()).toBe("alex");
    writeStoredUserId(null);
    expect(readStoredUserId()).toBeNull();
  });
});

describe("streamChatWithAgent SSE consumer", () => {
  it("parses chunked progress, metrics, and final result SSE blocks", async () => {
    const progressEvents: SseProgressEvent[] = [];
    const metricsReceived: AgentRunMetrics[] = [];

    const mockResult: AgentChatResponse = {
      session_id: "chat_123",
      status: "itinerary_ready",
      assistant_message: "Here is your Warsaw -> Miami itinerary.",
      missing_mandatory: [],
      awaiting_optional_preferences: false,
      extracted_slots: {
        origin: "Warsaw",
        destination: "Miami",
        destinations: [{ city: "Miami", days: 3 }],
        return_to_origin: true,
        intercity_transport: "flight",
        preferences: [],
        dietary_preferences: [],
      },
      itinerary: null,
      history: [],
    };

    const chunks = [
      'event: progress\ndata: {"stage":"tool_start","tool":"plan_intercity_route","message":"Planning route..."}\n\n',
      'event: metrics\ndata: {"run_id":"run_1","endpoint":"agent_chat","destination":"Miami","model":"gemini","started_at":"2026-12-01","total_duration_ms":1200,"llm_call_count":2,"tool_call_count":1,"prompt_tokens":100,"completion_tokens":50,"total_tokens":150,"estimated_cost_usd":0.0001,"critic_passed":true,"revision_triggered":false,"tool_calls":[]}\n\nevent: result\n',
      `data: ${JSON.stringify(mockResult)}\n\nevent: done\ndata: {"status":"completed"}\n\n`,
    ];

    let idx = 0;
    const encoder = new TextEncoder();
    const fakeStream = new ReadableStream({
      pull(controller) {
        if (idx < chunks.length) {
          controller.enqueue(encoder.encode(chunks[idx++]));
        } else {
          controller.close();
        }
      },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(fakeStream, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        })
      )
    );

    const result = await streamChatWithAgent(
      {
        message: "From Warsaw to Miami",
        guest_memories: ["[dietary] Vegetarian"],
      },
      {
        onProgress: (ev) => progressEvents.push(ev),
        onMetrics: (m) => {
          metricsReceived.push(m);
        },
      }
    );

    expect(progressEvents).toHaveLength(1);
    expect(progressEvents[0].tool).toBe("plan_intercity_route");
    expect(metricsReceived[0]?.run_id).toBe("run_1");
    expect(result.session_id).toBe("chat_123");
    expect(result.extracted_slots.origin).toBe("Warsaw");
  });
});
