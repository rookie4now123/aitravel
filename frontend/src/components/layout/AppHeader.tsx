import { Button } from "@/components/ui/button";

export type PageView = "home" | "result" | "history" | "memory";

type Props = {
  currentView: PageView;
  hasTrip: boolean;
  tripLabel?: string | null;
  activeUserId: string | null;
  activeMemCount: number;
  isDirty?: boolean;
  onShowHome: () => void;
  onShowResult: () => void;
  onShowHistory: () => void;
  onShowMemory: () => void;
};

export default function AppHeader({
  currentView,
  hasTrip,
  tripLabel,
  activeUserId,
  activeMemCount,
  isDirty = false,
  onShowHome,
  onShowResult,
  onShowHistory,
  onShowMemory,
}: Props) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur mb-5">
      <div className="max-w-6xl mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        {/* Brand */}
        <button
          type="button"
          onClick={onShowHome}
          className="flex items-center gap-2.5 text-left group"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white text-sm font-bold shadow-xs group-hover:bg-blue-700 transition">
            ✈️
          </span>
          <div>
            <div className="text-base font-extrabold tracking-tight text-slate-900 leading-tight">
              Travel Assistant
            </div>
            <div className="text-[11px] font-medium text-slate-500 leading-tight">
              AI Multi-City Planner
            </div>
          </div>
        </button>

        {/* Primary Navigation */}
        <nav className="flex flex-wrap items-center gap-1.5" aria-label="Primary navigation">
          <Button
            size="sm"
            variant={currentView === "home" ? "default" : "ghost"}
            onClick={onShowHome}
          >
            Plan Trip
          </Button>

          {hasTrip && (
            <Button
              size="sm"
              variant={currentView === "result" ? "default" : "ghost"}
              onClick={onShowResult}
              className="gap-1.5 max-w-[220px]"
            >
              <span className="truncate">
                {tripLabel ? `Itinerary: ${tripLabel}` : "Current Itinerary"}
              </span>
              {isDirty && (
                <span
                  title="Unsaved changes"
                  className="h-2 w-2 shrink-0 rounded-full bg-amber-400"
                />
              )}
            </Button>
          )}

          <Button
            size="sm"
            variant={currentView === "history" ? "default" : "ghost"}
            onClick={onShowHistory}
          >
            Saved Trips
          </Button>
          <Button
            size="sm"
            variant={currentView === "memory" ? "default" : "ghost"}
            onClick={onShowMemory}
          >
            Preferences &amp; Metrics
          </Button>
        </nav>

        {/* Visitor / Member Memory Pill */}
        <button
          type="button"
          onClick={onShowMemory}
          title="Manage Visitor/Member Preferences & Agent Metrics"
          className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-200 transition"
        >
          <span>{activeUserId ? `👤 ${activeUserId}` : "🌐 Visitor"}</span>
          <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
            {activeMemCount} {activeUserId ? "memories" : "prefs"}
          </span>
        </button>
      </div>
    </header>
  );
}
