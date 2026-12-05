import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  SegmentedPillGroup,
  useSegmentedPillItem,
} from '@/components/ui/SegmentedPillGroup'
import ChatPlanner from '../components/plan/ChatPlanner'
import MultiCityForm from '../components/plan/MultiCityForm'
import SseProgressPanel, {
  applySseProgressEvent,
} from '../components/plan/SseProgressPanel'
import type { SseStepItem } from '../components/plan/SseProgressPanel'
import { formatGuestMemoriesForApi } from '../services/api'
import {
  prefersReducedMotion,
  runDirectionalPaneTransition,
} from '../utils/motion'
import type { MiniBarExpansionOrigin } from '../utils/motion'
import type {
  AgentRunMetrics,
  GuestMemoryItem,
  Itinerary,
  SseProgressEvent,
  TripSlots,
} from '../types'

function WorkspaceModeButton({
  mode,
  label,
  onClick,
}: {
  mode: 'chat' | 'form'
  label: string
  onClick: () => void
}) {
  const { ref, isActive, fallbackClassName, onPointerDown, onKeyDown } =
    useSegmentedPillItem(mode)

  return (
    <button
      ref={ref}
      type="button"
      role="tab"
      aria-selected={isActive}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onClick={onClick}
      className={`relative z-10 rounded-full px-4 py-1.5 text-sm font-medium transition-colors duration-150 cursor-pointer ${
        isActive
          ? 'text-[var(--miro-on-primary)]'
          : 'text-[var(--miro-steel)] hover:text-[var(--miro-ink)]'
      } ${fallbackClassName}`}
    >
      {label}
    </button>
  )
}

type Props = {
  activeUserId: string | null
  guestMemories: GuestMemoryItem[]
  chatSessionId: string | null
  latestItinerary: Itinerary | null
  onChatSessionChange: (sessionId: string | null) => void
  onGenerated: (
    itinerary: Itinerary,
    metrics?: AgentRunMetrics | null,
    openResultPage?: boolean,
  ) => void
  onOpenResult: (transitionOrigin?: MiniBarExpansionOrigin) => void
}

export default function Home({
  activeUserId,
  guestMemories,
  chatSessionId,
  latestItinerary,
  onChatSessionChange,
  onGenerated,
  onOpenResult,
}: Props) {
  const [planMode, setPlanMode] = useState<'chat' | 'form'>('chat')
  const [importedSlots, setImportedSlots] = useState<TripSlots | null>(null)

  const [sseSteps, setSseSteps] = useState<SseStepItem[]>([])
  const [sseStatusText, setSseStatusText] = useState('')
  const [lastMetrics, setLastMetrics] = useState<AgentRunMetrics | null>(null)

  const boardRef = useRef<HTMLDivElement | null>(null)
  const subtabPaneRef = useRef<HTMLDivElement | null>(null)
  const planModeRef = useRef<'chat' | 'form'>('chat')
  planModeRef.current = planMode

  function switchPlanMode(nextMode: 'chat' | 'form') {
    if (nextMode === planModeRef.current) {
      return
    }
    const direction: -1 | 1 = nextMode === 'form' ? 1 : -1
    runDirectionalPaneTransition({
      direction,
      target: 'subtab',
      paneElement: subtabPaneRef.current,
      update: () => setPlanMode(nextMode),
    })
  }

  const guestMemoryStrings = useMemo(
    () => formatGuestMemoriesForApi(guestMemories),
    [guestMemories],
  )

  function resetProgress() {
    setSseSteps([])
    setSseStatusText('Streaming live SSE agent progress...')
    setLastMetrics(null)
  }

  function clearProgress() {
    setSseSteps([])
    setSseStatusText('')
    setLastMetrics(null)
  }

  function handleProgressEvent(ev: SseProgressEvent) {
    setSseSteps((prev) => applySseProgressEvent(prev, ev))
  }

  function handleProgressFinished(metrics?: AgentRunMetrics | null) {
    setSseSteps((prev) =>
      prev.map((item) =>
        item.status === 'running' ? { ...item, status: 'done' } : item,
      ),
    )
    if (metrics) {
      setLastMetrics(metrics)
      setSseStatusText(
        `Completed in ${(metrics.total_duration_ms / 1000).toFixed(1)}s · ${metrics.total_tokens.toLocaleString()} tokens · $${metrics.estimated_cost_usd.toFixed(5)}`,
      )
    } else {
      setSseStatusText('Completed')
    }
  }

  function handleProgressError(msg: string) {
    setSseSteps((prev) =>
      prev.map((item) =>
        item.status === 'running' ? { ...item, status: 'warn' } : item,
      ),
    )
    setSseStatusText(msg)
  }

  function handleUseSlotsInForm(slots: TripSlots) {
    setImportedSlots({ ...slots })
    switchPlanMode('form')
    toast.success('Copied chat trip details into the Multi-City Form.')
  }

  function focusWorkspace(mode: 'chat' | 'form') {
    switchPlanMode(mode)
    boardRef.current?.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start',
    })
  }

  return (
    <div className="space-y-16 sm:space-y-24">
      {/* Hero Band (Miro Marketing Signature) */}
      <section className="pt-4 sm:pt-10 pb-2 text-center space-y-6">
        <div className="flex flex-wrap items-center justify-center gap-2">
          <span className="rounded-full bg-[var(--miro-surface-featured)] px-3 py-1 text-[13px] font-semibold text-[var(--miro-blue)]">
            AI Travel Workspace
          </span>
          <span className="rounded-full bg-[var(--miro-surface-yellow)] px-3 py-1 text-[13px] font-semibold text-[var(--miro-yellow-dark)]">
            5 Live Tools + Critic
          </span>
        </div>

        <h1 className="max-w-4xl mx-auto text-4xl sm:text-5xl md:text-[60px] xl:text-[72px] font-medium tracking-[-1.5px] xl:tracking-[-2px] leading-[1.05] text-[var(--miro-ink-deep)]">
          Plan multi-city trips on one visual board.
        </h1>

        <p className="max-w-2xl mx-auto text-base sm:text-lg font-normal leading-relaxed text-[var(--miro-slate)]">
          Start with natural conversation or structured stops. Get
          weather-adapted daily schedules, inter-city routing, transparent
          budgets, and interactive maps.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <Button size="lg" onClick={() => focusWorkspace('chat')}>
            Start with AI Agent
          </Button>
          <Button
            size="lg"
            variant="outline"
            onClick={() => focusWorkspace('form')}
          >
            Open multi-city form
          </Button>
        </div>
      </section>

      {/* Interactive Whiteboard Mockup Container */}
      <section ref={boardRef} className="scroll-mt-28">
        <div className="miro-whiteboard-mockup overflow-hidden">
          {/* Whiteboard Chrome Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-[var(--miro-hairline-soft)] bg-[var(--miro-canvas)]">
            <div className="flex items-center gap-3">
              {/* Sticky-note palette dots */}
              <div
                className="hidden sm:flex items-center gap-1.5"
                aria-hidden="true"
              >
                <span className="h-3 w-3 rounded-full bg-[#ffd02f]" />
                <span className="h-3 w-3 rounded-full bg-[#0fbcb0]" />
                <span className="h-3 w-3 rounded-full bg-[#ffd8f4]" />
                <span className="h-3 w-3 rounded-full bg-[#ff9999]" />
              </div>

              {/* Pill-style mode switcher with shared sliding selection pill */}
              <SegmentedPillGroup
                value={planMode}
                role="tablist"
                aria-label="Planning mode"
                className="rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] p-1"
                pillClassName="bg-[var(--miro-primary)]"
              >
                <WorkspaceModeButton
                  mode="chat"
                  label="💬 Chat with AI Agent"
                  onClick={() => switchPlanMode('chat')}
                />
                <WorkspaceModeButton
                  mode="form"
                  label="📋 Multi-City Form"
                  onClick={() => switchPlanMode('form')}
                />
              </SegmentedPillGroup>
            </div>

            <div className="flex items-center gap-2 text-xs text-[var(--miro-slate)]">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold ${
                  activeUserId
                    ? 'bg-[var(--miro-surface-featured)] text-[var(--miro-blue)]'
                    : 'bg-[var(--miro-teal-light)] text-[var(--miro-moss-dark)]'
                }`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {activeUserId
                  ? `Member: ${activeUserId} (SQLite memory)`
                  : `Visitor Mode · ${guestMemories.length} local prefs`}
              </span>
            </div>
          </div>

          {/* Whiteboard Dot-Grid Surface */}
          <div className="miro-board-grid p-4 sm:p-6 lg:p-8 overflow-x-clip">
            <div ref={subtabPaneRef} className="miro-subtab-pane space-y-5">
              {planMode === 'chat' ? (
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
          </div>
        </div>
      </section>

      {/* Pastel Sticky-Note Feature Grid (Miro signature: pastel cards paired with white cards) */}
      <section className="space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <span className="inline-block rounded-full bg-[var(--miro-surface-yellow)] px-3 py-1 text-[13px] font-semibold text-[var(--miro-yellow-dark)]">
              Visual Trip Architecture
            </span>
            <h2 className="text-3xl sm:text-[36px] font-medium tracking-[-0.5px] leading-[1.2] text-[var(--miro-ink-deep)]">
              Everything your route needs, organized like sticky notes.
            </h2>
          </div>
          <Button variant="outline" onClick={() => focusWorkspace('form')}>
            Configure custom stops →
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {/* Pastel Yellow Card */}
          <div className="rounded-[28px] bg-[#ffd02f] text-[#1c1c1e] p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <span className="inline-block rounded-full bg-[#1c1c1e] px-3 py-1 text-xs font-semibold text-white">
                Multi-City Logistics
              </span>
              <h3 className="text-[22px] font-medium leading-[1.3]">
                Door-to-door intercity legs
              </h3>
              <p className="text-sm text-[#1c1c1e]/80 leading-relaxed">
                Chain unlimited stops with flights, rail, road trips, or
                ferries—with return-to-origin control and fare links.
              </p>
            </div>
            <div className="text-xs font-semibold uppercase tracking-[0.5px] text-[#1c1c1e]/75">
              Auto · Flight · Rail · Car · Ferry
            </div>
          </div>

          {/* White Feature Card */}
          <div className="rounded-[28px] bg-[var(--miro-canvas)] border border-[var(--miro-hairline-soft)] p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <span className="inline-block rounded-full bg-[var(--miro-surface-featured)] px-3 py-1 text-xs font-semibold text-[var(--miro-blue)]">
                AI Agent + Critic
              </span>
              <h3 className="text-[22px] font-medium leading-[1.3] text-[var(--miro-ink-deep)]">
                Verified by 5 live tools
              </h3>
              <p className="text-sm text-[var(--miro-slate)] leading-relaxed">
                Real-time SSE progress streams weather lookups, semantic local
                guides, venue checks, and automatic critic revisions.
              </p>
            </div>
            <div className="text-xs font-semibold uppercase tracking-[0.5px] text-[var(--miro-blue)]">
              Live Streaming Execution
            </div>
          </div>

          {/* Pastel Teal Card */}
          <div className="rounded-[28px] bg-[var(--miro-teal-light)] text-[var(--miro-ink)] p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <span className="inline-block rounded-full bg-[var(--miro-canvas)] px-3 py-1 text-xs font-semibold text-[var(--miro-moss-dark)]">
                Weather-Adapted
              </span>
              <h3 className="text-[22px] font-medium leading-[1.3]">
                Climate-aware daily flow
              </h3>
              <p className="text-sm text-[var(--miro-ink)]/80 leading-relaxed">
                Matches each city&apos;s forecast to indoor/outdoor picks and
                builds a multi-climate packing checklist automatically.
              </p>
            </div>
            <div className="text-xs font-semibold uppercase tracking-[0.5px] text-[var(--miro-moss-dark)]">
              City-by-City Forecasts
            </div>
          </div>

          {/* Pastel Rose Card */}
          <div className="rounded-[28px] bg-[var(--miro-rose-light)] text-[var(--miro-ink)] p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <span className="inline-block rounded-full bg-[var(--miro-canvas)] px-3 py-1 text-xs font-semibold text-[#1c1c1e]">
                Interactive Map
              </span>
              <h3 className="text-[22px] font-medium leading-[1.3]">
                Day-filtered route canvas
              </h3>
              <p className="text-sm text-[var(--miro-ink)]/80 leading-relaxed">
                Inspect full multi-city trajectories or zoom into any single
                day&apos;s spots, hotels, and transit connections.
              </p>
            </div>
            <div className="text-xs font-semibold uppercase tracking-[0.5px] text-[var(--miro-ink)]/70">
              OpenStreetMap Powered
            </div>
          </div>

          {/* Pastel Coral Card */}
          <div className="rounded-[28px] bg-[var(--miro-coral-light)] text-[#1c1c1e] p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <span className="inline-block rounded-full bg-white/85 px-3 py-1 text-xs font-semibold text-[#600000]">
                Personal Memory
              </span>
              <h3 className="text-[22px] font-medium leading-[1.3]">
                Visitor or member recall
              </h3>
              <p className="text-sm text-[#1c1c1e]/80 leading-relaxed">
                Store dietary rules and travel style locally in Visitor Mode or
                persist across trips with a Member ID.
              </p>
            </div>
            <div className="text-xs font-semibold uppercase tracking-[0.5px] text-[#600000]">
              Dietary &amp; Style Prioritized
            </div>
          </div>

          {/* White Feature Card */}
          <div className="rounded-[28px] bg-[var(--miro-canvas)] border border-[var(--miro-hairline-soft)] p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <span className="inline-block rounded-full bg-[var(--miro-surface)] border border-[var(--miro-hairline)] px-3 py-1 text-xs font-semibold text-[var(--miro-slate)]">
                Export &amp; Iterate
              </span>
              <h3 className="text-[22px] font-medium leading-[1.3] text-[var(--miro-ink-deep)]">
                Day-level AI adjustments
              </h3>
              <p className="text-sm text-[var(--miro-slate)] leading-relaxed">
                Tweak any day in plain English, track day-by-day budgets, and
                export clean PDF or Markdown travel dossiers.
              </p>
            </div>
            <div className="text-xs font-semibold uppercase tracking-[0.5px] text-[var(--miro-slate)]">
              PDF &amp; Markdown Ready
            </div>
          </div>
        </div>
      </section>

      {/* Dark CTA Banner (Miro signature: #1c1c1e, 32px radius, white pill button) */}
      <section className="rounded-[32px] bg-[#1c1c1e] text-white px-6 py-12 sm:px-12 sm:py-16 text-center space-y-6">
        <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-1 text-xs font-semibold text-[#ffd02f]">
          Ready in seconds
        </div>
        <h2 className="max-w-2xl mx-auto text-3xl sm:text-[42px] font-medium tracking-[-1px] leading-[1.15]">
          Turn your next trip idea into a living itinerary board.
        </h2>
        <p className="max-w-xl mx-auto text-sm sm:text-base text-[#a5a8b5]">
          No account required to start. Describe your cities, dates, and
          pace—and watch the AI agent assemble your route live.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Button
            size="lg"
            onClick={() => focusWorkspace('chat')}
            className="bg-white text-[#1c1c1e] hover:bg-white/90"
          >
            Get started free
          </Button>
          <Button
            size="lg"
            variant="outline"
            onClick={() => focusWorkspace('form')}
            className="border-white/25 text-white hover:bg-white/10"
          >
            Build step-by-step
          </Button>
        </div>
      </section>
    </div>
  )
}
