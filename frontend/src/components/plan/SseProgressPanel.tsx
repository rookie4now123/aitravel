import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { getCurrentLanguage } from '../../i18n'
import { translateSseEvent } from '../../utils/i18nHelpers'
import { useCompactReflow } from '../../utils/useCompactReflow'
import type { AgentRunMetrics, SseProgressEvent } from '../../types'

export type SseStepItem = {
  id: string
  stage: string
  tool?: string
  message: string
  status: 'running' | 'done' | 'warn'
  durationMs?: number
}

export function applySseProgressEvent(
  prev: SseStepItem[],
  ev: SseProgressEvent,
): SseStepItem[] {
  const next = [...prev]
  const resolvedMessage =
    getCurrentLanguage() !== 'en' || !ev.message
      ? translateSseEvent(ev)
      : ev.message
  if (ev.stage === 'tool_end' && ev.tool) {
    for (let i = next.length - 1; i >= 0; i -= 1) {
      if (
        next[i].stage === 'tool_start' &&
        next[i].tool === ev.tool &&
        next[i].status === 'running'
      ) {
        next[i] = {
          ...next[i],
          message: resolvedMessage,
          status: ev.ok === false ? 'warn' : 'done',
          durationMs: ev.duration_ms,
        }
        return next
      }
    }
  }

  const updated = next.map((item) =>
    item.status === 'running' && item.stage !== 'tool_start'
      ? { ...item, status: 'done' as const }
      : item,
  )

  const itemStatus: SseStepItem['status'] =
    ev.stage === 'critic_result' || ev.stage === 'fallback'
      ? ev.passed === false
        ? 'warn'
        : 'done'
      : ev.stage === 'revision'
        ? 'warn'
        : 'running'

  updated.push({
    id: `${Date.now()}_${updated.length}`,
    stage: ev.stage,
    tool: ev.tool,
    message: resolvedMessage,
    status: itemStatus,
    durationMs: ev.duration_ms,
  })
  return updated
}

type Props = {
  steps: SseStepItem[]
  statusText: string
  metrics: AgentRunMetrics | null
  isRunning?: boolean
  compact?: boolean
  maxListHeightClass?: string
  onCancel?: () => void
}

export default function SseProgressPanel({
  steps,
  statusText,
  metrics,
  isRunning = false,
  compact = false,
  maxListHeightClass = 'max-h-56',
  onCancel,
}: Props) {
  const { t } = useTranslation()
  const listRef = useRef<HTMLUListElement | null>(null)
  const stepKeys = useMemo(() => steps.map((s) => s.id), [steps])
  const layoutSignature = useMemo(
    () =>
      steps
        .map((s) => `${s.id}:${s.status}:${s.message}:${s.durationMs ?? ''}`)
        .join('\u0000'),
    [steps],
  )

  const { setItemRef } = useCompactReflow({
    keys: stepKeys,
    layoutSignature,
    axis: 'y',
    containerRef: listRef,
  })

  useEffect(() => {
    if (listRef.current && steps.length > 0) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [steps.length])

  if (steps.length === 0 && !statusText) {
    return null
  }

  return (
    <div
      className={`rounded-2xl border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] ${
        compact ? 'p-3.5 space-y-2.5' : 'p-5 space-y-3'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[var(--miro-ink)]">
        <span className="flex items-center gap-2">
          <span
            className={`inline-block h-2.5 w-2.5 rounded-full ${
              isRunning
                ? 'bg-[var(--miro-blue)] animate-pulse motion-reduce:animate-none'
                : 'bg-[var(--miro-success)]'
            }`}
          />
          ⚡ {t('generating.liveAgentExecution')}
        </span>
        <div className="flex items-center gap-2">
          <span className="font-normal text-[var(--miro-slate)]">
            {statusText}
          </span>
          {onCancel && isRunning && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onCancel}
              className="h-7 px-2.5 text-xs"
            >
              {t('common.cancel')}
            </Button>
          )}
        </div>
      </div>

      {steps.length > 0 && (
        <ul
          ref={listRef}
          className={`space-y-1.5 ${maxListHeightClass} overflow-y-auto pr-0.5`}
        >
          {steps.map((step) => (
            <li
              key={step.id}
              ref={(el) => setItemRef(step.id, el)}
              data-sse-step-id={step.id}
              className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-xs ${
                step.status === 'done'
                  ? 'border-[var(--miro-teal)]/30 bg-[var(--miro-teal-light)] text-[var(--miro-moss-dark)]'
                  : step.status === 'warn'
                    ? 'border-[var(--miro-yellow-deep)]/30 bg-[var(--miro-surface-yellow)] text-[var(--miro-yellow-dark)]'
                    : 'border-[var(--miro-blue)]/30 bg-[var(--miro-surface-featured)] text-[var(--miro-blue)]'
              }`}
            >
              <span className="break-words font-medium">
                {step.status === 'done'
                  ? '✅'
                  : step.status === 'warn'
                    ? '⚠️'
                    : '⏳'}{' '}
                {step.message}
              </span>
              {step.durationMs != null && (
                <span className="shrink-0 font-mono text-[11px] opacity-80">
                  {step.durationMs} ms
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {metrics && (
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
    </div>
  )
}
