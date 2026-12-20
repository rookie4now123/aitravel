import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import '../../i18n'
import {
  SegmentedPillGroup,
  useSegmentedPillItem,
} from '@/components/ui/SegmentedPillGroup'
import type { WeatherConflictDay, WeatherForecastResponse } from '../../types'
import { runDirectionalPaneTransition } from '../../utils/motion'
import { formatWeatherDate } from '../../utils/tripFormatters'
import { getWeatherVisual } from '../../utils/weatherVisuals'

type Props = {
  weatherCities: string[]
  weatherByCity: Record<string, WeatherForecastResponse>
  selectedWeatherCity: string
  weatherLoading: boolean
  weatherError: string
  onSelectCity: (city: string) => void
  conflicts?: WeatherConflictDay[]
  loadingSwapDayIndex?: number | null
  onPreviewWeatherSwaps?: (dayIndex: number) => void
}

function WeatherCityPill({
  city,
  onClick,
}: {
  city: string
  onClick: () => void
}) {
  const { ref, isActive, fallbackClassName, onPointerDown, onKeyDown } =
    useSegmentedPillItem(city)

  return (
    <button
      ref={ref}
      type="button"
      role="tab"
      aria-selected={isActive}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onClick={onClick}
      className={`relative z-10 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors duration-150 cursor-pointer ${
        isActive
          ? 'text-[var(--miro-on-primary)]'
          : 'text-[var(--miro-steel)] hover:text-[var(--miro-ink)]'
      } ${fallbackClassName}`}
    >
      {city}
    </button>
  )
}

export default function WeatherForecastCard({
  weatherCities,
  weatherByCity,
  selectedWeatherCity,
  weatherLoading,
  weatherError,
  onSelectCity,
  conflicts = [],
  loadingSwapDayIndex = null,
  onPreviewWeatherSwaps,
}: Props) {
  const { t } = useTranslation()
  const weatherPaneRef = useRef<HTMLDivElement | null>(null)

  const activeWeather = selectedWeatherCity
    ? weatherByCity[selectedWeatherCity]
    : undefined

  const activeConflicts = conflicts.filter((conflict) => {
    if (weatherCities.length <= 1 || !conflict.city) {
      return true
    }
    return (
      conflict.city.trim().toLowerCase() ===
      selectedWeatherCity.trim().toLowerCase()
    )
  })

  function formatAlertLabel(conflict: WeatherConflictDay): string {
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

  function handleSelectCity(city: string) {
    if (city === selectedWeatherCity) {
      return
    }
    const prevIdx = weatherCities.indexOf(selectedWeatherCity)
    const nextIdx = weatherCities.indexOf(city)
    const direction: -1 | 0 | 1 =
      prevIdx === -1 || nextIdx === -1 ? 0 : nextIdx > prevIdx ? 1 : -1

    runDirectionalPaneTransition({
      direction,
      target: 'weather',
      paneElement: weatherPaneRef.current,
      update: () => onSelectCity(city),
    })
  }

  return (
    <Card id="sec-weather" className="border-[var(--miro-hairline)]">
      <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span>🌦️ {t('result.weatherForecast')}</span>
          {weatherCities.length > 1 && (
            <SegmentedPillGroup
              value={selectedWeatherCity}
              role="tablist"
              aria-label="Forecast city"
              className="flex-wrap gap-1 rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] p-1"
              pillClassName="bg-[var(--miro-primary)]"
            >
              {weatherCities.map((city) => (
                <WeatherCityPill
                  key={city}
                  city={city}
                  onClick={() => handleSelectCity(city)}
                />
              ))}
            </SegmentedPillGroup>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-5 overflow-x-clip">
        <div ref={weatherPaneRef} className="miro-weather-pane">
          {weatherLoading ? (
            <div className="text-center py-4 text-sm text-[var(--miro-slate)]">
              {t('result.loadingWeather')}
            </div>
          ) : weatherError && !activeWeather ? (
            <div className="text-center py-4 text-sm text-[var(--miro-red-ink)]">
              {weatherError}
            </div>
          ) : activeWeather ? (
            <div className="space-y-3">
              <div className="text-xs text-[var(--miro-slate)]">
                {t('result.showingLiveForecast', {
                  city: activeWeather.province
                    ? `${activeWeather.city}, ${activeWeather.province}`
                    : activeWeather.city,
                })}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                {activeWeather.days.map((day, i) => {
                  const visual = getWeatherVisual(day.day_weather)
                  return (
                    <div
                      key={`${day.date}-${i}`}
                      className={`p-3.5 border rounded-2xl text-center transition-transform duration-150 hover:-translate-y-0.5 motion-reduce:transform-none ${visual.cardClass}`}
                    >
                      <div className="font-semibold text-xs text-[var(--miro-ink)]">
                        {formatWeatherDate(day.date, day.week)}
                      </div>
                      <div className="flex justify-center my-2">
                        {visual.icon}
                      </div>
                      <div
                        className={`text-base font-semibold ${visual.tempClass}`}
                      >
                        {day.day_temp || '-'}° / {day.night_temp || '-'}°
                      </div>
                      <div className="text-[11px] font-medium text-[var(--miro-ink)]/85 mt-1 truncate">
                        {day.day_weather || '-'}
                      </div>
                      {day.precip_prob != null && (
                        <div className="text-[11px] text-[var(--miro-blue)] font-medium mt-0.5 tabular-nums">
                          💧 {day.precip_prob}%
                        </div>
                      )}
                      {day.night_weather &&
                        day.night_weather !== day.day_weather && (
                          <div className="text-[11px] text-[var(--miro-slate)] truncate">
                            Night: {day.night_weather}
                          </div>
                        )}
                    </div>
                  )
                })}
              </div>
              {activeConflicts.length > 0 && onPreviewWeatherSwaps && (
                <div className="space-y-2 pt-1">
                  {activeConflicts.map((conflict) => {
                    const isLoading = loadingSwapDayIndex === conflict.day_index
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
                    return (
                      <div
                        key={`wx-conflict-${conflict.day_index}-${conflict.date}`}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300/60 bg-amber-50/70 px-3 py-2 text-xs text-amber-950 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-100"
                      >
                        <span>
                          <strong>Day {conflict.day_index}:</strong>{' '}
                          {formatAlertLabel(conflict)} — {affectedLabel}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onPreviewWeatherSwaps(conflict.day_index)
                          }
                          disabled={isLoading}
                          className="shrink-0 rounded-md bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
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
                </div>
              )}
            </div>
          ) : (
            <div className="text-center py-4 text-sm text-[var(--miro-slate)]">
              No weather data available for{' '}
              {selectedWeatherCity || 'this destination'}.
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
