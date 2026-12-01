import { useState } from "react";
import AccountMemoryPanel from "../components/memory/AccountMemoryPanel";
import AgentObservabilityPanel from "../components/memory/AgentObservabilityPanel";
import type { GuestMemoryItem } from "../types";

type Props = {
  active: boolean;
  activeUserId: string | null;
  guestMemories: GuestMemoryItem[];
  onSwitchAccount: (userId: string | null) => void;
  onUpdateGuestMemories: (items: GuestMemoryItem[]) => void;
  onMemberMemoryCountChange: (count: number) => void;
};

export default function MemoryMetrics({
  active,
  activeUserId,
  guestMemories,
  onSwitchAccount,
  onUpdateGuestMemories,
  onMemberMemoryCountChange,
}: Props) {
  const [activeTab, setActiveTab] = useState<"profile" | "metrics">("profile");

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl bg-slate-200 p-1">
          <button
            type="button"
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              activeTab === "profile"
                ? "bg-white text-slate-900 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
            onClick={() => setActiveTab("profile")}
          >
            👤 Profile &amp; Preferences
          </button>
          <button
            type="button"
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              activeTab === "metrics"
                ? "bg-white text-slate-900 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
            onClick={() => setActiveTab("metrics")}
          >
            📊 Developer Metrics
          </button>
        </div>
        <span className="text-xs text-slate-500">
          {activeTab === "profile"
            ? "Manage travel preferences & identity mode"
            : "Internal LLM & tool execution telemetry"}
        </span>
      </div>

      {activeTab === "profile" ? (
        <AccountMemoryPanel
          active={active}
          activeUserId={activeUserId}
          guestMemories={guestMemories}
          onSwitchAccount={onSwitchAccount}
          onUpdateGuestMemories={onUpdateGuestMemories}
          onMemberMemoryCountChange={onMemberMemoryCountChange}
        />
      ) : (
        <AgentObservabilityPanel active={active} />
      )}
    </div>
  );
}
