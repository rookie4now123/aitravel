import { useMemo, useRef } from 'react'
import { Button } from '@/components/ui/button'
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
  if (ev.stage === 'tool_end' && ev.tool) {
    for (let i = next.length - 1; i >= 0; i -= 1) {
      if (
        next[i].stage === 'tool_start' &&
        next[i].tool === ev.tool &&
        next[i].status === 'running'
      ) {
        next[i] = {
          ...next[i],
          message: ev.message,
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
    message: ev.message,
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
  onCancel?: () => void
}

export default function SseProgressPanel({
  steps,
  statusText,
  metrics,
  isRunning = false,
  compact = false,
  onCancel,
}: Props) {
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
          ⚡ Live Agent Execution
        </span>
        <div className="flex items-center gap-2">
          <span className="font-normal text-[var(--miro-slate)]">
            {statusText}
          </span>
          {isRunning && onCancel && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-3 text-[11px]"
              onClick={onCancel}
            >
              Stop
            </Button>
          )}
        </div>
      </div>

      {steps.length > 0 && (
        <ul
          ref={listRef}
          className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5"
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
          Run: {metrics.run_id} · LLM Calls: {metrics.llm_call_count} · Tools:{' '}
          {metrics.tool_call_count} · Revision:{' '}
          {metrics.revision_triggered ? 'Yes' : 'No'}
        </div>
      )}
    </div>
  )
}
