import { useEffect, useMemo, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import { Check, Loader2, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import i18n from '../i18n'
import type { SseStepItem } from '../components/plan/SseProgressPanel'
import PlaneRouteProgressBar from '../components/plan/PlaneRouteProgressBar'
import type { AgentRunMetrics, Itinerary } from '../types'
import { prefersReducedMotion } from '../utils/motion'

const GENERATION_PROGRESS_STAGES = new Set([
  'memory_recall',
  'agent_start',
  'tool_start',
  'tool_end',
  'drafting',
  'critic_start',
  'critic_result',
  'revision',
  'assembling',
  'editing',
  'fallback',
])

export function isGenerationProgressStage(stage: string): boolean {
  return GENERATION_PROGRESS_STAGES.has(stage)
}

export type GenerationProgressSummary = {
  percent: number
  phaseLabel: string
  activePhaseIndex: number
}

const MILESTONE_KEYS = [
  'generating.milestones.understand',
  'generating.milestones.researchTools',
  'generating.milestones.draftPlan',
  'generating.milestones.qualityCheck',
] as const

export function computeGenerationProgress(
  steps: SseStepItem[],
  isCompleted: boolean,
  translate?: TFunction,
): GenerationProgressSummary {
  const t = translate ?? i18n.t.bind(i18n)
  if (isCompleted) {
    return {
      percent: 100,
      phaseLabel: t('generating.phases.ready'),
      activePhaseIndex: 4,
    }
  }

  let percent = 8
  let phaseLabel = t('generating.phases.initializing')
  let activePhaseIndex = 0
  let toolStartCount = 0
  let toolEndCount = 0

  for (const step of steps) {
    switch (step.stage) {
      case 'intake':
        if (percent < 14) {
          percent = 14
          phaseLabel = t('generating.phases.understanding')
          activePhaseIndex = 0
        }
        break
      case 'memory_recall':
        if (percent < 18) {
          percent = 18
          phaseLabel = step.message || t('generating.phases.understanding')
          activePhaseIndex = 0
        }
        break
      case 'agent_start':
        if (percent < 22) {
          percent = 22
          phaseLabel = t('generating.phases.launching')
          activePhaseIndex = 1
        }
        break
      case 'editing':
        if (percent < 45) {
          percent = 45
          phaseLabel = t('generating.phases.updating')
          activePhaseIndex = 2
        }
        break
      case 'tool_start': {
        toolStartCount += 1
        if (step.status === 'done' || step.status === 'warn') {
          toolEndCount += 1
        }
        const toolPct = 24 + Math.min(toolStartCount * 5 + toolEndCount * 4, 46)
        if (toolPct > percent) {
          percent = toolPct
        }
        phaseLabel = step.message || t('generating.phases.gathering')
        activePhaseIndex = 1
        break
      }
      case 'tool_end': {
        toolEndCount += 1
        const toolPct = 26 + Math.min(toolStartCount * 5 + toolEndCount * 4, 46)
        if (toolPct > percent) {
          percent = toolPct
        }
        phaseLabel = step.message || t('generating.phases.verifying')
        activePhaseIndex = 1
        break
      }
      case 'drafting':
        if (percent < 76) {
          percent = 76
        }
        phaseLabel = t('generating.phases.drafting')
        activePhaseIndex = 2
        break
      case 'critic_start':
        if (percent < 86) {
          percent = 86
        }
        phaseLabel = t('generating.phases.critic')
        activePhaseIndex = 3
        break
      case 'revision':
        if (percent < 91) {
          percent = 91
        }
        phaseLabel = t('generating.phases.refining')
        activePhaseIndex = 3
        break
      case 'critic_result':
      case 'fallback':
        if (percent < 94) {
          percent = 94
        }
        phaseLabel = t('generating.phases.finalizing')
        activePhaseIndex = 3
        break
      case 'assembling':
        if (percent < 97) {
          percent = 97
        }
        phaseLabel = step.message || t('generating.phases.finalizing')
        activePhaseIndex = 3
        break
      default:
        break
    }
  }

  return {
    percent: Math.min(percent, 97),
    phaseLabel,
    activePhaseIndex,
  }
}

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

type Props = {
  steps: SseStepItem[]
  statusText: string
  metrics: AgentRunMetrics | null
  completedItinerary: Itinerary | null
  errorMessage: string | null
  tripLabel?: string | null
  onCancel?: () => void
  onBackToChat: () => void
  onCompleteJump: (itinerary: Itinerary) => void
}

export default function GeneratingView({
  steps,
  statusText,
  metrics,
  completedItinerary,
  errorMessage,
  tripLabel,
  onCancel,
  onBackToChat,
  onCompleteJump,
}: Props) {
  const { t } = useTranslation()
  const [activeIndex, setActiveIndex] = useState(() =>
    steps.length > 0 ? 0 : -1,
  )
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const jumpedRef = useRef(false)
  const onCompleteJumpRef = useRef(onCompleteJump)
  onCompleteJumpRef.current = onCompleteJump

  useEffect(() => {
    jumpedRef.current = false
    setElapsedSeconds(0)
  }, [])

  const allStepsShown = steps.length === 0 || activeIndex >= steps.length - 1
  const isCompletedReady = Boolean(
    completedItinerary && allStepsShown && !errorMessage,
  )

  // Track elapsed seconds while generating
  useEffect(() => {
    if (isCompletedReady || errorMessage) {
      return
    }
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [isCompletedReady, errorMessage])

  // Display one step sentence at a time: current disappears, next appears
  useEffect(() => {
    if (steps.length === 0) {
      setActiveIndex(-1)
      return
    }
    if (activeIndex < 0) {
      setActiveIndex(0)
      return
    }
    if (activeIndex >= steps.length) {
      setActiveIndex(steps.length - 1)
      return
    }
    if (activeIndex === steps.length - 1) {
      return
    }

    const reduced = prefersReducedMotion()
    const delayMs = reduced ? 110 : completedItinerary ? 240 : 520

    const timer = window.setTimeout(() => {
      setActiveIndex((prev) => Math.min(prev + 1, steps.length - 1))
    }, delayMs)

    return () => window.clearTimeout(timer)
  }, [steps.length, activeIndex, completedItinerary])

  // Jump automatically to Trip Board once final step has been shown & itinerary is ready
  useEffect(() => {
    if (!isCompletedReady || !completedItinerary || jumpedRef.current) {
      return
    }
    const reduced = prefersReducedMotion()
    const timer = window.setTimeout(
      () => {
        if (!jumpedRef.current) {
          jumpedRef.current = true
          onCompleteJumpRef.current(completedItinerary)
        }
      },
      reduced ? 220 : 650,
    )
    return () => window.clearTimeout(timer)
  }, [isCompletedReady, completedItinerary])

  const safeActiveIndex =
    steps.length === 0 ? -1 : Math.min(activeIndex, steps.length - 1)

  const stepsThroughCurrent = useMemo(() => {
    if (safeActiveIndex < 0) {
      return []
    }
    return steps.slice(0, safeActiveIndex + 1)
  }, [steps, safeActiveIndex])

  const currentStep = useMemo(() => {
    if (safeActiveIndex < 0 || safeActiveIndex >= steps.length) {
      return null
    }
    const raw = steps[safeActiveIndex]
    if (isCompletedReady && raw.status === 'running') {
      return { ...raw, status: 'done' as const }
    }
    return raw
  }, [steps, safeActiveIndex, isCompletedReady])

  const progress = useMemo(
    () => computeGenerationProgress(stepsThroughCurrent, isCompletedReady, t),
    [stepsThroughCurrent, isCompletedReady, t],
  )

  const inferredRouteTitle = useMemo(() => {
    const startStep = steps.find((s) => s.stage === 'agent_start')
    if (!startStep) {
      return null
    }
    const match = startStep.message.match(
      /^Starting AI travel planner for (.+?)(?:\.\.\.)?$/i,
    )
    return match?.[1]?.trim() || null
  }, [steps])

  const displayTitle =
    completedItinerary?.destination ||
    inferredRouteTitle ||
    tripLabel ||
    t('generating.titleFallback')

  const panelStatusText = isCompletedReady
    ? statusText || t('generating.completed')
    : errorMessage
      ? errorMessage
      : t('generating.streamingProgress')

  return (
    <div className="min-h-screen w-full miro-board-grid px-4 sm:px-8 py-8 sm:py-12">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Progress Bar Card */}
        <section
          aria-label="Trip generation progress"
          className="miro-whiteboard-mockup p-5 sm:p-8 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                  errorMessage
                    ? 'bg-[var(--miro-red-bg)] text-[var(--miro-red-ink)]'
                    : isCompletedReady
                      ? 'bg-[var(--miro-teal-light)] text-[var(--miro-moss-dark)]'
                      : 'bg-[var(--miro-surface-featured)] text-[var(--miro-blue)]'
                }`}
              >
                {isCompletedReady ? (
                  <Check className="h-3.5 w-3.5" />
                ) : errorMessage ? (
                  <Sparkles className="h-3.5 w-3.5" />
                ) : (
                  <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                )}
                {errorMessage
                  ? t('generating.badgeInterrupted')
                  : isCompletedReady
                    ? t('generating.badgeCompleted')
                    : t('generating.badgeGenerating')}
              </span>
              <span className="text-xs font-mono text-[var(--miro-slate)]">
                {formatElapsed(elapsedSeconds)}
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              {onCancel && !isCompletedReady && !errorMessage && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={onCancel}
                >
                  {t('common.cancel')}
                </Button>
              )}
              <span className="text-sm font-mono font-semibold text-[var(--miro-ink-deep)]">
                {progress.percent}%
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-medium tracking-tight text-[var(--miro-ink-deep)]">
              {displayTitle}
            </h1>
            <p className="text-sm text-[var(--miro-slate)]">
              {errorMessage || progress.phaseLabel}
            </p>
          </div>

          {/* Main Progress Bar */}
          <div className="space-y-3">
            <PlaneRouteProgressBar
              percent={progress.percent}
              ariaLabel={t('generating.progressAria')}
              isCompleted={isCompletedReady}
              isError={Boolean(errorMessage)}
            />

            {/* 4-Stage Milestone Pills */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {MILESTONE_KEYS.map((key, idx) => {
                const label = t(key)
                const isDone =
                  isCompletedReady || idx < progress.activePhaseIndex
                const isActive =
                  !isCompletedReady &&
                  !errorMessage &&
                  idx === progress.activePhaseIndex
                return (
                  <div
                    key={key}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition-colors ${
                      isDone
                        ? 'border-[var(--miro-teal)]/35 bg-[var(--miro-teal-light)] text-[var(--miro-moss-dark)]'
                        : isActive
                          ? 'border-[var(--miro-blue)]/40 bg-[var(--miro-surface-featured)] text-[var(--miro-blue)]'
                          : 'border-[var(--miro-hairline-soft)] bg-[var(--miro-surface-soft)] text-[var(--miro-steel)]'
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
                        isDone
                          ? 'bg-[var(--miro-success)] text-white'
                          : isActive
                            ? 'bg-[var(--miro-blue)] text-white'
                            : 'bg-[var(--miro-hairline)] text-[var(--miro-slate)]'
                      }`}
                    >
                      {isDone ? '✓' : idx + 1}
                    </span>
                    <span className="truncate">{label}</span>
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        {errorMessage && (
          <div className="rounded-2xl border border-[var(--miro-red-border)] bg-[var(--miro-red-bg)] px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-sm text-[var(--miro-red-ink)]">
            <span>{errorMessage}</span>
            <Button type="button" size="sm" onClick={onBackToChat}>
              {t('generating.backToChat')}
            </Button>
          </div>
        )}

        {/* Single-Line One-Step-at-a-Time Live SSE Ticker */}
        <section
          aria-label={t('generating.liveAgentExecution')}
          className="rounded-2xl border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] p-5 space-y-3 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[var(--miro-ink)]">
            <span className="flex items-center gap-2">
              <span
                className={`inline-block h-2.5 w-2.5 rounded-full ${
                  !isCompletedReady && !errorMessage
                    ? 'bg-[var(--miro-blue)] animate-pulse motion-reduce:animate-none'
                    : 'bg-[var(--miro-success)]'
                }`}
              />
              ⚡ {t('generating.liveAgentExecution')}
            </span>
            <div className="flex items-center gap-2">
              <span className="font-normal text-[var(--miro-slate)]">
                {panelStatusText}
              </span>
            </div>
          </div>

          {currentStep && (
            <div
              key={currentStep.id}
              data-sse-step-id={currentStep.id}
              className={`animate-in fade-in slide-in-from-bottom-1 duration-200 flex items-center justify-between gap-3 rounded-full border px-4 py-2.5 text-xs sm:text-sm ${
                currentStep.status === 'done'
                  ? 'border-[var(--miro-teal)]/40 bg-[var(--miro-teal-light)] text-[var(--miro-moss-dark)]'
                  : currentStep.status === 'warn'
                    ? 'border-[var(--miro-yellow-deep)]/40 bg-[var(--miro-surface-yellow)] text-[var(--miro-yellow-dark)]'
                    : 'border-[var(--miro-blue)]/35 bg-[var(--miro-surface-featured)] text-[var(--miro-blue)]'
              }`}
            >
              <span className="min-w-0 flex-1 truncate font-medium">
                {currentStep.status === 'done'
                  ? '✅'
                  : currentStep.status === 'warn'
                    ? '⚠️'
                    : '⏳'}{' '}
                {currentStep.message}
              </span>
              {currentStep.durationMs != null && (
                <span className="shrink-0 font-mono text-xs opacity-80">
                  {currentStep.durationMs} ms
                </span>
              )}
            </div>
          )}

          {isCompletedReady && metrics && (
            <div className="text-[11px] text-[var(--miro-slate)] font-mono pt-1 border-t border-[var(--miro-hairline-soft)]">
              {t('generating.runSummary', {
                runId: metrics.run_id,
                llmCalls: metrics.llm_call_count,
                toolCalls: metrics.tool_call_count,
                revision: metrics.revision_triggered
                  ? t('generating.yes')
                  : t('generating.no'),
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
