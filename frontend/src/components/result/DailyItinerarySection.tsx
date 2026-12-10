import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import '../../i18n'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { Itinerary, WeatherForecastResponse } from '../../types'
import {
  getAccordionTransitionTiming,
  prefersReducedMotion,
} from '../../utils/motion'
import {
  computeDayBudgets,
  findDayWeather,
  formatShortDate,
  googleMapsLink,
} from '../../utils/tripFormatters'
import { getWeatherVisual } from '../../utils/weatherVisuals'

type Props = {
  itinerary: Itinerary
  weatherByCity: Record<string, WeatherForecastResponse>
  selectedMapDay: number | 'all'
  focusableDays: Set<number>
  highlightedDay?: { dayIndex: number; tick: number } | null
  onFocusDayOnMap: (dayIndex: number) => void
}

function SpotImage({ src, alt }: { src: string; alt: string }) {
  const [hidden, setHidden] = useState(false)
  if (hidden) {
    return null
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setHidden(true)}
      className="w-full max-h-48 object-cover rounded-xl border border-[var(--miro-hairline-soft)]"
    />
  )
}

function extractMealBadges(name: string, notes?: string | null): string[] {
  const text = `${name} ${notes || ''}`.toLowerCase()
  const badges: string[] = []
  if (text.includes('vegan')) {
    badges.push('🌱 Vegan')
  } else if (text.includes('vegetarian') || text.includes('veggie')) {
    badges.push('🥗 Vegetarian')
  }
  if (text.includes('gluten-free') || text.includes('gluten free')) {
    badges.push('🌾 Gluten-Free')
  }
  if (
    text.includes('mild') ||
    text.includes('less spicy') ||
    text.includes('non-spicy')
  ) {
    badges.push('🌶️ Mild')
  }
  if (
    text.includes('seafood') ||
    text.includes('fish') ||
    text.includes('crab') ||
    text.includes('mahi')
  ) {
    badges.push('🐟 Seafood')
  }
  if (
    text.includes('cafe') ||
    text.includes('café') ||
    text.includes('coffee') ||
    text.includes('bakery')
  ) {
    badges.push('☕ Cafe')
  }
  if (badges.length === 0) {
    badges.push('🍽️ Local Pick')
  }
  return badges.slice(0, 2)
}

export default function DailyItinerarySection({
  itinerary,
  weatherByCity,
  selectedMapDay,
  focusableDays,
  highlightedDay,
  onFocusDayOnMap,
}: Props) {
  const { t } = useTranslation()
  const [expandedDays, setExpandedDays] = useState<Set<number>>(
    () =>
      new Set(
        itinerary.days.filter((d) => d.day_index <= 2).map((d) => d.day_index),
      ),
  )
  const [recentEditedDay, setRecentEditedDay] = useState<number | null>(null)

  const dayCardRefs = useRef<Map<number, HTMLDivElement>>(new Map())
  const dayBodyRefs = useRef<Map<number, HTMLDivElement>>(new Map())
  const activeAnimationsRef = useRef<Set<Animation>>(new Set())
  const pendingTransitionRef = useRef<{
    prevTops: Map<number, number>
    openedDays: Set<number>
  } | null>(null)

  const cancelActiveAnimations = useCallback(() => {
    for (const anim of activeAnimationsRef.current) {
      anim.cancel()
    }
    activeAnimationsRef.current.clear()
  }, [])

  useEffect(() => {
    cancelActiveAnimations()
    pendingTransitionRef.current = null
    setRecentEditedDay(null)
    setExpandedDays(
      new Set(
        itinerary.days.filter((d) => d.day_index <= 2).map((d) => d.day_index),
      ),
    )
  }, [cancelActiveAnimations, itinerary.trip_id])

  useEffect(() => cancelActiveAnimations, [cancelActiveAnimations])

  const dayTotalsMap = useMemo(() => {
    const map = new Map<number, number>()
    for (const row of computeDayBudgets(itinerary)) {
      map.set(row.key, row.total)
    }
    return map
  }, [itinerary])

  const allExpanded =
    itinerary.days.length > 0 &&
    itinerary.days.every((d) => expandedDays.has(d.day_index))

  function captureDayPositions(openedDays: number[]) {
    const prevTops = new Map<number, number>()
    for (const [dayIndex, el] of dayCardRefs.current.entries()) {
      if (el.isConnected) {
        prevTops.set(dayIndex, el.getBoundingClientRect().top)
      }
    }
    pendingTransitionRef.current = {
      prevTops,
      openedDays: new Set(openedDays),
    }
  }

  function toggleDay(dayIndex: number) {
    const isOpening = !expandedDays.has(dayIndex)
    captureDayPositions(isOpening ? [dayIndex] : [])
    setExpandedDays((prev) => {
      const next = new Set(prev)
      if (next.has(dayIndex)) {
        next.delete(dayIndex)
      } else {
        next.add(dayIndex)
      }
      return next
    })
  }

  function toggleAll() {
    if (allExpanded) {
      captureDayPositions([])
      setExpandedDays(new Set())
    } else {
      const newlyOpened = itinerary.days
        .filter((d) => !expandedDays.has(d.day_index))
        .map((d) => d.day_index)
      captureDayPositions(newlyOpened)
      setExpandedDays(new Set(itinerary.days.map((d) => d.day_index)))
    }
  }

  // Post-edit WAAPI emerald highlight glow + auto-expand + smooth scroll into view
  useEffect(() => {
    if (!highlightedDay) {
      return
    }
    const targetDay = highlightedDay.dayIndex
    setRecentEditedDay(targetDay)
    setExpandedDays((prev) => {
      if (prev.has(targetDay)) {
        return prev
      }
      const next = new Set(prev)
      next.add(targetDay)
      return next
    })

    const frame = window.requestAnimationFrame(() => {
      const cardEl = dayCardRefs.current.get(targetDay)
      if (!cardEl) {
        return
      }
      cardEl.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'nearest',
      })
      if (!prefersReducedMotion() && typeof cardEl.animate === 'function') {
        cardEl.animate(
          [
            { boxShadow: '0 0 0 0 rgba(0, 180, 115, 0.55)' },
            {
              boxShadow: '0 0 0 12px rgba(0, 180, 115, 0.18)',
              offset: 0.45,
            },
            { boxShadow: '0 0 0 0 rgba(0, 180, 115, 0)' },
          ],
          { duration: 1400, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' },
        )
      }
    })

    const clearTimer = window.setTimeout(() => {
      setRecentEditedDay((curr) => (curr === targetDay ? null : curr))
    }, 4500)

    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(clearTimer)
    }
  }, [highlightedDay])

  useLayoutEffect(() => {
    const pending = pendingTransitionRef.current
    if (!pending) {
      return
    }
    pendingTransitionRef.current = null

    const { durationMs, staggerMs, easing, reduced } =
      getAccordionTransitionTiming()
    const { prevTops, openedDays } = pending

    function trackAnimation(anim: Animation, onDone?: () => void) {
      activeAnimationsRef.current.add(anim)
      const cleanup = () => {
        activeAnimationsRef.current.delete(anim)
        onDone?.()
      }
      anim.onfinish = cleanup
      anim.oncancel = cleanup
    }

    cancelActiveAnimations()
    if (!reduced) {
      for (const day of itinerary.days) {
        const cardEl = dayCardRefs.current.get(day.day_index)
        const prevTop = prevTops.get(day.day_index)
        if (
          !cardEl ||
          prevTop === undefined ||
          typeof cardEl.animate !== 'function'
        ) {
          continue
        }
        const deltaY = prevTop - cardEl.getBoundingClientRect().top
        if (Math.abs(deltaY) < 0.5) {
          continue
        }
        trackAnimation(
          cardEl.animate(
            [
              { transform: `translate3d(0, ${deltaY}px, 0)` },
              { transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: durationMs, easing },
          ),
        )
      }
    }

    const staggerBaseDelay = Math.round(durationMs * 0.38)
    const staggerDuration = Math.max(160, Math.round(durationMs * 0.72))

    for (const dayIndex of openedDays) {
      const bodyEl = dayBodyRefs.current.get(dayIndex)
      if (!bodyEl || typeof bodyEl.animate !== 'function') {
        continue
      }

      if (reduced) {
        trackAnimation(
          bodyEl.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: durationMs,
            easing,
          }),
        )
        continue
      }

      bodyEl.style.transformOrigin = 'top center'
      trackAnimation(
        bodyEl.animate(
          [
            {
              opacity: 0,
              transform: 'translate3d(0, -10px, 0) scaleY(0.96)',
            },
            {
              opacity: 1,
              transform: 'translate3d(0, 0, 0) scaleY(1)',
            },
          ],
          { duration: durationMs, easing },
        ),
        () => {
          bodyEl.style.transformOrigin = ''
        },
      )

      const staggerBlocks = bodyEl.querySelectorAll<HTMLElement>(
        "[data-itinerary-block='true']",
      )
      staggerBlocks.forEach((block, idx) => {
        if (typeof block.animate !== 'function') {
          return
        }
        const delay = staggerBaseDelay + Math.min(idx, 8) * staggerMs
        trackAnimation(
          block.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 8px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            {
              duration: staggerDuration,
              delay,
              easing,
              fill: 'backwards',
            },
          ),
        )
      })
    }
  }, [cancelActiveAnimations, expandedDays, itinerary.days])

  const fallbackCity = itinerary.destinations[0] || itinerary.destination

  return (
    <Card id="sec-daily" className="border-[var(--miro-hairline)]">
      <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span>📅 Daily Itinerary</span>
          <Button type="button" size="sm" variant="outline" onClick={toggleAll}>
            {allExpanded ? t('result.collapseAll') : t('result.expandAll')}
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 pt-5">
        {itinerary.days.map((day) => {
          const isOpen = expandedDays.has(day.day_index)
          const isFocused = selectedMapDay === day.day_index
          const isRecentlyEdited = recentEditedDay === day.day_index
          const dayWeather = findDayWeather(
            weatherByCity,
            day.city,
            day.date,
            fallbackCity,
          )
          const weatherVisual = dayWeather
            ? getWeatherVisual(dayWeather.day_weather)
            : null
          const dayTotal = dayTotalsMap.get(day.day_index) ?? 0

          return (
            <div
              key={day.day_index}
              ref={(el) => {
                if (el) {
                  dayCardRefs.current.set(day.day_index, el)
                } else {
                  dayCardRefs.current.delete(day.day_index)
                }
              }}
              data-day-index={day.day_index}
              className={`relative overflow-hidden border rounded-2xl bg-[var(--miro-canvas)] transition-colors ${
                isRecentlyEdited
                  ? 'border-2 border-[var(--miro-success)] bg-[var(--miro-success-light)]/25'
                  : isFocused
                    ? 'border-2 border-[var(--miro-blue)] bg-[var(--miro-surface-featured)]/30'
                    : 'border-[var(--miro-hairline)]'
              }`}
            >
              {/* Accessible non-nested header bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-4">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggleDay(day.day_index)}
                  className="flex flex-wrap items-center gap-2 text-left flex-1 min-w-[200px] cursor-pointer"
                >
                  <span className="text-xs text-[var(--miro-steel)] w-3">
                    {isOpen ? '▾' : '▸'}
                  </span>
                  <span className="rounded-full bg-[var(--miro-primary)] px-2.5 py-0.5 text-xs font-semibold text-[var(--miro-on-primary)]">
                    Day {day.day_index}
                  </span>
                  {day.city && (
                    <span className="rounded-full bg-[var(--miro-teal-light)] px-2.5 py-0.5 text-xs font-semibold text-[var(--miro-moss-dark)]">
                      {day.city}
                    </span>
                  )}
                  {isRecentlyEdited && (
                    <span className="rounded-full bg-[var(--miro-success)] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                      ✨ Updated
                    </span>
                  )}
                  <span className="font-medium text-[var(--miro-ink-deep)]">
                    {day.theme || 'Daily Exploration'}
                  </span>
                </button>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {dayWeather && weatherVisual && (
                    <span
                      title={`Weather in ${day.city || fallbackCity}`}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${weatherVisual.badgeClass}`}
                    >
                      {weatherVisual.miniIcon}
                      <span>
                        {dayWeather.day_weather || 'Weather'} ·{' '}
                        {dayWeather.day_temp || '-'}°/
                        {dayWeather.night_temp || '-'}°
                      </span>
                    </span>
                  )}
                  {dayTotal > 0 && (
                    <span className="rounded-full bg-[var(--miro-surface-yellow)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--miro-yellow-dark)] tabular-nums">
                      ~${dayTotal.toFixed(0)}
                    </span>
                  )}
                  <span className="text-[var(--miro-slate)]">
                    {day.date || formatShortDate(day.date)}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant={isFocused ? 'blue' : 'outline'}
                    disabled={!focusableDays.has(day.day_index)}
                    title={
                      !focusableDays.has(day.day_index)
                        ? 'No map coordinates for this day'
                        : isFocused
                          ? 'Click to show full route'
                          : `Zoom map to Day ${day.day_index}`
                    }
                    className="h-7 px-3 text-[11px]"
                    onClick={() => onFocusDayOnMap(day.day_index)}
                  >
                    {isFocused ? 'Focused ✓' : 'Focus Map'}
                  </Button>
                </div>
              </div>

              {isOpen && (
                <div
                  ref={(el) => {
                    if (el) {
                      dayBodyRefs.current.set(day.day_index, el)
                    } else {
                      dayBodyRefs.current.delete(day.day_index)
                    }
                  }}
                  data-day-body={day.day_index}
                  className="px-4 pb-4 pt-3 border-t border-[var(--miro-hairline-soft)] space-y-3 text-sm"
                >
                  {/* Spots */}
                  {day.spots.map((spot, idx) => (
                    <div
                      key={`${day.day_index}-spot-${idx}`}
                      data-itinerary-block="true"
                      className="rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)] p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="font-medium text-[var(--miro-ink-deep)]">
                            📍 {spot.name}
                            {spot.start_time && spot.end_time
                              ? ` (${spot.start_time} – ${spot.end_time})`
                              : ''}
                          </strong>
                          {(spot.estimated_cost ?? 0) > 0 && (
                            <span className="rounded-full bg-[var(--miro-surface-yellow)] px-2 py-0.5 text-[11px] font-semibold text-[var(--miro-yellow-dark)]">
                              ${spot.estimated_cost?.toFixed(0)}
                            </span>
                          )}
                        </div>
                        <a
                          href={googleMapsLink(
                            `${spot.name} ${spot.address || day.city || itinerary.destination}`,
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-medium text-[var(--miro-blue)] hover:underline"
                        >
                          Google Maps ↗
                        </a>
                      </div>

                      {spot.image_url && (
                        <SpotImage src={spot.image_url} alt={spot.name} />
                      )}
                      {spot.address && (
                        <div className="text-xs text-[var(--miro-slate)]">
                          Address: {spot.address}
                        </div>
                      )}
                      {spot.description && (
                        <p className="text-xs text-[var(--miro-ink)]/85 leading-relaxed">
                          {spot.description}
                        </p>
                      )}
                    </div>
                  ))}

                  {/* Meals */}
                  {day.meals.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.5px] text-[var(--miro-steel)]">
                        🍽️ Meals
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {day.meals.map((m, idx) => {
                          const mealBadges = extractMealBadges(m.name, m.notes)
                          return (
                            <div
                              key={`${day.day_index}-meal-${idx}`}
                              data-itinerary-block="true"
                              className="rounded-xl border border-[#f5cfa8]/60 dark:border-amber-500/30 bg-[var(--miro-orange-light)] px-3.5 py-2.5 flex items-start justify-between gap-2"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="text-xs font-semibold text-[var(--miro-ink)]">
                                  {m.name}
                                </div>
                                <div className="flex flex-wrap gap-1">
                                  {mealBadges.map((badge) => (
                                    <span
                                      key={badge}
                                      className="rounded-full bg-[var(--miro-canvas)]/80 border border-[#f5cfa8]/70 dark:border-amber-500/30 px-2 py-0.5 text-[10px] font-semibold text-[var(--miro-orange-dark)]"
                                    >
                                      {badge}
                                    </span>
                                  ))}
                                </div>
                                <div className="text-[11px] text-[var(--miro-orange-dark)] leading-snug">
                                  {m.meal_type}
                                  {m.notes ? ` · ${m.notes}` : ''}
                                </div>
                              </div>
                              <div className="shrink-0 flex flex-col items-end gap-1">
                                {(m.estimated_cost ?? 0) > 0 && (
                                  <span className="text-[11px] font-semibold text-[var(--miro-orange-dark)] tabular-nums">
                                    ${m.estimated_cost?.toFixed(0)}
                                  </span>
                                )}
                                <a
                                  href={googleMapsLink(
                                    `${m.name} ${day.city || itinerary.destination}`,
                                  )}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[11px] font-medium text-[var(--miro-blue)] hover:underline"
                                >
                                  Map ↗
                                </a>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {/* Hotel */}
                  {day.hotel && (
                    <div
                      data-itinerary-block="true"
                      className="rounded-xl border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <div className="text-xs font-semibold text-[var(--miro-ink)]">
                          🏨 {day.hotel.name}
                          {day.hotel.level ? ` (${day.hotel.level})` : ''}
                        </div>
                        {day.hotel.address && (
                          <div className="text-[11px] text-[var(--miro-slate)]">
                            {day.hotel.address}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        {(day.hotel.estimated_cost ?? 0) > 0 && (
                          <span className="font-semibold text-[var(--miro-ink)] tabular-nums">
                            ${day.hotel.estimated_cost?.toFixed(0)}/night
                          </span>
                        )}
                        <a
                          href={googleMapsLink(
                            `${day.hotel.name} ${day.hotel.address || day.city || itinerary.destination}`,
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-[var(--miro-blue)] hover:underline"
                        >
                          Map ↗
                        </a>
                      </div>
                    </div>
                  )}

                  {/* Local Transport */}
                  {day.transport.length > 0 && (
                    <div
                      data-itinerary-block="true"
                      className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--miro-slate)]"
                    >
                      <strong className="font-medium text-[var(--miro-ink)]">
                        🚇 Transit:
                      </strong>
                      {day.transport.map((tr, idx) => (
                        <span
                          key={`${day.day_index}-tr-${idx}`}
                          className="rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-2.5 py-0.5 text-[11px]"
                        >
                          {tr.distance_km != null
                            ? `${tr.mode} (${tr.distance_km.toFixed(1)} km / ${tr.estimated_minutes ?? 0} min)`
                            : `${tr.mode}${tr.duration ? ` (${tr.duration})` : ''}`}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Notes */}
                  {day.notes.length > 0 && (
                    <div
                      data-itinerary-block="true"
                      className="rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface-yellow)] px-3.5 py-2.5 text-xs text-[var(--miro-yellow-dark)]"
                    >
                      <strong className="font-semibold">📝 Notes:</strong>{' '}
                      {day.notes.join(' | ')}
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
