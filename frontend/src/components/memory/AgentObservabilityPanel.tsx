import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import '../../i18n'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { getAgentMetrics, getQuotaStatus } from '../../services/api'
import type { AgentObservabilitySummary, QuotaStatus } from '../../types'

const EXPECTED_TOOLS = [
  'fetch_weather_forecast',
  'search_local_guide',
  'fetch_wikivoyage_guide',
  'search_places',
  'plan_intercity_route',
]

const TOOL_BAR_COLORS = [
  'var(--miro-blue)',
  'var(--miro-teal)',
  '#ffd02f',
  '#ff9999',
  'var(--miro-moss-dark)',
  'var(--miro-primary)',
]

type Props = {
  active: boolean
}

export default function AgentObservabilityPanel({ active }: Props) {
  const { t } = useTranslation()
  const [metrics, setMetrics] = useState<AgentObservabilitySummary | null>(null)
  const [quota, setQuota] = useState<QuotaStatus | null>(null)
  const [metricsLoading, setMetricsLoading] = useState(false)

  async function loadMetrics() {
    setMetricsLoading(true)
    try {
      const [metricsRes, quotaRes] = await Promise.allSettled([
        getAgentMetrics(20),
        getQuotaStatus(),
      ])
      if (metricsRes.status === 'fulfilled') {
        setMetrics(metricsRes.value)
      } else {
        console.error(metricsRes.reason)
        toast.error('Failed to fetch agent metrics.')
      }
      if (quotaRes.status === 'fulfilled') {
        setQuota(quotaRes.value)
      }
    } finally {
      setMetricsLoading(false)
    }
  }

  useEffect(() => {
    if (active) {
      void loadMetrics()
    }
  }, [active])

  const toolNames = Array.from(
    new Set([
      ...EXPECTED_TOOLS,
      ...(metrics ? Object.keys(metrics.tool_usage_counts) : []),
    ]),
  )
  const maxToolCount = Math.max(
    1,
    ...toolNames.map((name) =>
      metrics ? (metrics.tool_usage_counts[name] ?? 0) : 0,
    ),
  )

  return (
    <Card className="border-[var(--miro-hairline)]">
      <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span>{t('memory.observabilityTitle')}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={metricsLoading}
            onClick={loadMetrics}
          >
            {metricsLoading
              ? t('memory.refreshing')
              : t('memory.refreshMetrics')}
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-7 pt-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)] p-5 text-center">
            <div className="text-xs font-medium text-[var(--miro-slate)]">
              {t('memory.totalRuns')}
            </div>
            <div className="text-3xl font-medium tracking-tight mt-1.5 text-[var(--miro-ink-deep)]">
              {metrics?.total_runs_recorded ?? 0}
            </div>
          </div>
          <div className="rounded-2xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)] p-5 text-center">
            <div className="text-xs font-medium text-[var(--miro-slate)]">
              {t('memory.avgLatency')}
            </div>
            <div className="text-3xl font-medium tracking-tight mt-1.5 text-[var(--miro-ink-deep)]">
              {metrics
                ? `${(metrics.avg_latency_ms / 1000).toFixed(1)} s`
                : '0.0 s'}
            </div>
          </div>
          <div className="rounded-2xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)] p-5 text-center">
            <div className="text-xs font-medium text-[var(--miro-slate)]">
              {t('memory.totalTokens')}
            </div>
            <div className="text-3xl font-medium tracking-tight mt-1.5 text-[var(--miro-ink-deep)]">
              {(metrics?.total_tokens ?? 0).toLocaleString()}
            </div>
          </div>
          <div className="rounded-2xl border-2 border-[var(--miro-blue)] bg-[var(--miro-surface-featured)] p-5 text-center">
            <div className="text-xs font-medium text-[var(--miro-blue)]">
              {t('memory.estimatedCost')}
            </div>
            <div className="text-3xl font-medium tracking-tight mt-1.5 text-[var(--miro-blue)]">
              ${(metrics?.total_estimated_cost_usd ?? 0).toFixed(4)}
            </div>
          </div>
        </div>

        {quota && (
          <div className="rounded-2xl border border-[var(--miro-hairline)] bg-[var(--miro-surface-soft)] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h4 className="text-sm font-semibold text-[var(--miro-ink-deep)]">
                  Public Guardrails &amp; Daily Quota
                </h4>
                <p className="text-xs text-[var(--miro-slate)]">
                  Per-IP rate limits and global daily token/USD kill switch
                  (resets 00:00 UTC)
                </p>
              </div>
              <span
                className={`rounded-full px-3 py-1 text-xs font-semibold ${
                  !quota.quota_enabled
                    ? 'bg-[var(--miro-surface)] text-[var(--miro-slate)]'
                    : quota.global_kill_switch_active
                      ? 'bg-[var(--miro-coral-light)] text-[var(--miro-coral-dark)]'
                      : 'bg-[var(--miro-success-light)] text-[var(--miro-moss-dark)]'
                }`}
              >
                {!quota.quota_enabled
                  ? 'Enforcement Disabled'
                  : quota.global_daily_limit_reason === 'daily_usage_limit'
                    ? 'Hit Total Daily Limit'
                    : quota.global_kill_switch_active
                      ? 'Kill Switch Active'
                      : 'Guardrails Active'}
              </span>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
              <div className="rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-canvas)] p-3.5">
                <div className="text-[var(--miro-slate)]">
                  IP Free Plans Left
                </div>
                <div className="text-lg font-semibold text-[var(--miro-ink-deep)] mt-0.5">
                  {quota.plans_remaining_today} / {quota.daily_free_plans_limit}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-canvas)] p-3.5">
                <div className="text-[var(--miro-slate)]">
                  IP Hourly Chat Left
                </div>
                <div className="text-lg font-semibold text-[var(--miro-ink-deep)] mt-0.5">
                  {quota.chat_remaining_this_hour} / {quota.hourly_chat_limit}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-canvas)] p-3.5">
                <div className="text-[var(--miro-slate)]">
                  Total Daily Usage
                </div>
                <div className="text-lg font-semibold text-[var(--miro-ink-deep)] mt-0.5">
                  {(quota.global_daily_requests_used ?? 0).toLocaleString()} /{' '}
                  {(quota.global_daily_requests_limit ?? 100).toLocaleString()}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-canvas)] p-3.5">
                <div className="text-[var(--miro-slate)]">
                  Global Daily Tokens
                </div>
                <div className="text-lg font-semibold text-[var(--miro-ink-deep)] mt-0.5">
                  {quota.global_daily_tokens_used.toLocaleString()} /{' '}
                  {quota.global_daily_tokens_limit.toLocaleString()}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-canvas)] p-3.5">
                <div className="text-[var(--miro-slate)]">
                  Global Daily Spend
                </div>
                <div className="text-lg font-semibold text-[var(--miro-ink-deep)] mt-0.5">
                  ${quota.global_daily_cost_usd.toFixed(4)} / $
                  {quota.global_daily_cost_limit_usd.toFixed(2)}
                </div>
              </div>
            </div>
          </div>
        )}

        <div>
          <h4 className="text-sm font-semibold text-[var(--miro-ink-deep)] mb-3">
            5-Tool Usage Breakdown
          </h4>
          <div className="space-y-3">
            {toolNames.map((toolName, toolIdx) => {
              const count = metrics
                ? (metrics.tool_usage_counts[toolName] ?? 0)
                : 0
              const widthPct =
                count > 0
                  ? Math.max(8, Math.round((count / maxToolCount) * 100))
                  : 0
              const barColor = TOOL_BAR_COLORS[toolIdx % TOOL_BAR_COLORS.length]
              return (
                <div
                  key={toolName}
                  className="grid grid-cols-[190px_1fr_40px] items-center gap-3 text-xs"
                >
                  <code className="truncate font-mono">{toolName}</code>
                  <div className="h-2.5 rounded-full bg-[var(--miro-surface)] border border-[var(--miro-hairline-soft)] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${widthPct}%`,
                        backgroundColor: barColor,
                      }}
                    />
                  </div>
                  <strong className="text-right font-semibold text-[var(--miro-ink)]">
                    {count}
                  </strong>
                </div>
              )
            })}
          </div>
        </div>

        <div>
          <h4 className="text-sm font-semibold text-[var(--miro-ink-deep)] mb-3">
            Recent Agent Runs
          </h4>
          {!metrics || metrics.recent_runs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--miro-hairline-strong)] bg-[var(--miro-surface-soft)] p-5 text-sm text-[var(--miro-slate)]">
              No agent runs recorded in this server session yet. Generate a trip
              or chat with the AI Agent on the Workspace page!
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--miro-hairline)]">
              <table className="w-full text-left text-xs border-collapse bg-[var(--miro-canvas)]">
                <thead>
                  <tr className="border-b border-[var(--miro-hairline)] bg-[var(--miro-surface)] text-[11px] font-semibold tracking-[0.5px] text-[var(--miro-slate)] uppercase">
                    <th className="py-3 px-4">Run ID</th>
                    <th className="py-3 px-4">Route / Destination</th>
                    <th className="py-3 px-4">Endpoint</th>
                    <th className="py-3 px-4">Duration</th>
                    <th className="py-3 px-4">LLM</th>
                    <th className="py-3 px-4">Tools</th>
                    <th className="py-3 px-4">Tokens</th>
                    <th className="py-3 px-4">Est. Cost</th>
                    <th className="py-3 px-4">Critic</th>
                  </tr>
                </thead>
                <tbody>
                  {metrics.recent_runs.map((run) => (
                    <tr
                      key={run.run_id}
                      className="border-b border-[var(--miro-hairline-soft)] last:border-b-0"
                    >
                      <td className="py-3 px-4 font-mono text-[var(--miro-blue)]">
                        {run.run_id}
                      </td>
                      <td className="py-3 px-4 font-medium text-[var(--miro-ink)]">
                        {run.destination || '-'}
                      </td>
                      <td className="py-3 px-4 font-mono text-[var(--miro-slate)]">
                        {run.endpoint}
                      </td>
                      <td className="py-3 px-4">
                        {run.total_duration_ms.toLocaleString()} ms
                      </td>
                      <td className="py-3 px-4">{run.llm_call_count}</td>
                      <td className="py-3 px-4">{run.tool_call_count}</td>
                      <td className="py-3 px-4">
                        {run.total_tokens.toLocaleString()}
                      </td>
                      <td className="py-3 px-4">
                        ${run.estimated_cost_usd.toFixed(5)}
                      </td>
                      <td className="py-3 px-4">
                        {run.revision_triggered ? (
                          <span className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-[var(--miro-surface-yellow)] text-[var(--miro-yellow-dark)]">
                            Revised
                          </span>
                        ) : run.critic_passed === false ? (
                          <span className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-[var(--miro-coral-light)] text-[var(--miro-coral-dark)]">
                            Flagged
                          </span>
                        ) : run.critic_passed === true ? (
                          <span className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-[var(--miro-success)] text-white">
                            Passed
                          </span>
                        ) : (
                          <span className="rounded-full bg-[var(--miro-surface)] px-2.5 py-0.5 text-[11px] text-[var(--miro-slate)]">
                            N/A
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
