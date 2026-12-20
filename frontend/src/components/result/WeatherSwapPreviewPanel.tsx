import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import '../../i18n'
import type {
  WeatherConflictDay,
  WeatherReplanResponse,
  WeatherSwapSuggestion,
} from '../../types'

type Props = {
  conflicts: WeatherConflictDay[]
  replanPreview: WeatherReplanResponse | null
  loadingSwapDayIndex: number | null
  applyingSwaps: boolean
  onPreviewWeatherSwaps: (dayIndex: number) => void
  onApplyWeatherSwaps: (
    dayIndex: number,
    acceptedSwaps: WeatherSwapSuggestion[],
  ) => void
  onDismissWeatherSwaps: () => void
}

export default function WeatherSwapPreviewPanel({
  conflicts,
  replanPreview,
  loadingSwapDayIndex,
  applyingSwaps,
  onPreviewWeatherSwaps,
  onApplyWeatherSwaps,
  onDismissWeatherSwaps,
}: Props) {
  const { t } = useTranslation()

  function formatConflictReason(conflict: WeatherConflictDay): string {
    if (conflict.alert_type === 'storm') {
      return t('result.weatherReplan.stormAlert', {
        defaultValue: 'Storm expected',
      })
    }
    if (conflict.alert_type === 'extreme_heat') {
      return t('result.weatherReplan.heatAlert', {
        temp: conflict.temp_max != null ? Math.round(conflict.temp_max) : 36,
        defaultValue: `Extreme heat expected (${conflict.temp_max != null ? Math.round(conflict.temp_max) : 36}°C)`,
      })
    }
    if (conflict.alert_type === 'extreme_cold') {
      return t('result.weatherReplan.coldAlert', {
        temp: conflict.temp_min != null ? Math.round(conflict.temp_min) : 0,
        defaultValue: `Freezing temperatures expected (${conflict.temp_min != null ? Math.round(conflict.temp_min) : 0}°C)`,
      })
    }
    return t('result.weatherReplan.rainAlert', {
      prob: conflict.precip_prob ?? 60,
      defaultValue: `Rain expected (${conflict.precip_prob ?? 60}%)`,
    })
  }
  const [acceptedIds, setAcceptedIds] = useState<Set<string>>(
    () => new Set((replanPreview?.swaps ?? []).map((swap) => swap.swap_id)),
  )

  useEffect(() => {
    setAcceptedIds(
      new Set((replanPreview?.swaps ?? []).map((swap) => swap.swap_id)),
    )
  }, [replanPreview])

  const pendingConflicts = conflicts.filter(
    (conflict) => replanPreview?.day_index !== conflict.day_index,
  )

  const toggleSwap = (swapId: string) => {
    setAcceptedIds((prev) => {
      const next = new Set(prev)
      if (next.has(swapId)) {
        next.delete(swapId)
      } else {
        next.add(swapId)
      }
      return next
    })
  }

  const acceptedSwaps = (replanPreview?.swaps ?? []).filter((swap) =>
    acceptedIds.has(swap.swap_id),
  )

  return (
    <div className="space-y-3">
      {pendingConflicts.map((conflict) => {
        const stopCount = conflict.affected_stops.length
        const affectedLabel =
          stopCount === 1
            ? t('result.weatherReplan.affectedStopsOne', {
                defaultValue: '1 outdoor stop affected',
              })
            : t('result.weatherReplan.affectedStopsMany', {
                count: stopCount,
                defaultValue: `${stopCount} outdoor stops affected`,
              })
        const isLoading = loadingSwapDayIndex === conflict.day_index

        return (
          <div
            key={`ai-wx-conflict-${conflict.day_index}-${conflict.date}`}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/70 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-100"
          >
            <span>
              <strong>
                {t('result.weatherReplan.aiBannerTitle', {
                  day: conflict.day_index,
                  defaultValue: `Weather alert for Day ${conflict.day_index}`,
                })}
                :
              </strong>{' '}
              {formatConflictReason(conflict)} — {affectedLabel}
            </span>
            <button
              type="button"
              onClick={() => onPreviewWeatherSwaps(conflict.day_index)}
              disabled={isLoading}
              className="shrink-0 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
            >
              {isLoading
                ? t('result.weatherReplan.findingSwaps', {
                    defaultValue: 'Finding indoor spots...',
                  })
                : t('result.weatherReplan.previewSwaps', {
                    defaultValue: 'Preview Indoor Swaps',
                  })}
            </button>
          </div>
        )
      })}

      {replanPreview && (
        <div className="rounded-2xl border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-[var(--miro-ink-deep)]">
                {t('result.weatherReplan.previewHeading', {
                  day: replanPreview.day_index,
                  defaultValue: `Indoor Swap Suggestions — Day ${replanPreview.day_index}`,
                })}
              </div>
              {replanPreview.weather_summary && (
                <div className="text-xs text-[var(--miro-slate)]">
                  {replanPreview.weather_summary}
                </div>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={applyingSwaps}
              onClick={onDismissWeatherSwaps}
            >
              {t('result.weatherReplan.dismiss', { defaultValue: 'Dismiss' })}
            </Button>
          </div>

          {replanPreview.swaps.length === 0 ? (
            <div className="rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)] px-3 py-2.5 text-xs text-[var(--miro-slate)]">
              {t('result.weatherReplan.noSwapsNeeded', {
                defaultValue: 'No indoor swaps are needed for this day.',
              })}
            </div>
          ) : (
            <>
              <div className="space-y-2.5">
                {replanPreview.swaps.map((swap) => {
                  const accepted = acceptedIds.has(swap.swap_id)
                  return (
                    <div
                      key={swap.swap_id}
                      className="rounded-xl border border-[var(--miro-hairline)] bg-[var(--miro-surface)] p-3 text-sm"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-xs text-[var(--miro-slate)] line-through">
                            {swap.original_stop_name}
                          </div>
                          <div className="font-semibold text-[var(--miro-ink-deep)]">
                            → {swap.suggested_stop.name}
                          </div>
                          {swap.suggested_stop.address && (
                            <div className="text-[11px] text-[var(--miro-slate)]">
                              {swap.suggested_stop.address}
                            </div>
                          )}
                          <p className="pt-0.5 text-xs text-[var(--miro-slate)]">
                            {swap.reason}
                            {swap.updated_transit_minutes != null &&
                              ` · ${t('result.weatherReplan.transitMinutes', {
                                minutes: swap.updated_transit_minutes,
                                defaultValue: `~${swap.updated_transit_minutes} min transit`,
                              })}`}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-pressed={accepted}
                          onClick={() => toggleSwap(swap.swap_id)}
                          className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                            accepted
                              ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                              : 'border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] text-[var(--miro-slate)] hover:text-[var(--miro-ink)]'
                          }`}
                        >
                          {accepted
                            ? t('result.weatherReplan.accepted', {
                                defaultValue: 'Accepted',
                              })
                            : t('result.weatherReplan.rejected', {
                                defaultValue: 'Rejected',
                              })}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="blue"
                  size="sm"
                  disabled={acceptedSwaps.length === 0 || applyingSwaps}
                  onClick={() =>
                    onApplyWeatherSwaps(replanPreview.day_index, acceptedSwaps)
                  }
                >
                  {applyingSwaps
                    ? t('result.weatherReplan.applyingSwaps', {
                        defaultValue: 'Applying swaps...',
                      })
                    : acceptedSwaps.length === 1
                      ? t('result.weatherReplan.applySwapsOne', {
                          defaultValue: 'Apply 1 Selected Swap',
                        })
                      : t('result.weatherReplan.applySwapsMany', {
                          count: acceptedSwaps.length,
                          defaultValue: `Apply ${acceptedSwaps.length} Selected Swaps`,
                        })}
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
