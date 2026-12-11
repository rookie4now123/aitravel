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
import type {
  Itinerary,
  SpotItem,
  TravelLeg,
  WeatherForecastResponse,
} from '../../types'
import {
  getAccordionTransitionTiming,
  prefersReducedMotion,
} from '../../utils/motion'
import {
  MODE_BADGE,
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
  intercityLegs?: TravelLeg[]
  onFocusDayOnMap: (dayIndex: number) => void
  onOpenFullMap?: () => void
}

function cleanDisplayAddress(
  rawAddress?: string | null,
  venueName?: string | null,
): string {
  if (!rawAddress) {
    return ''
  }
  const parts = rawAddress
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
  const venueLower = (venueName || '').trim().toLowerCase()
  const filtered: string[] = []
  const seen = new Set<string>()

  for (const part of parts) {
    const lower = part.toLowerCase()
    if (
      lower === 'metropolitan france' ||
      lower === 'france métropolitaine' ||
      lower.startsWith('quartier ') ||
      /\barrondissement\b/i.test(part)
    ) {
      continue
    }
    if (seen.has(lower)) {
      continue
    }
    if (
      filtered.length === 0 &&
      venueLower &&
      (lower === venueLower ||
        lower.includes(venueLower) ||
        venueLower.includes(lower))
    ) {
      seen.add(lower)
      continue
    }
    filtered.push(part)
    seen.add(lower)
  }

  return (filtered.length > 0 ? filtered.slice(0, 4) : parts.slice(0, 4)).join(
    ', ',
  )
}

function SpotCard({
  spot,
  city,
  destination,
  freeLabel,
}: {
  spot: SpotItem
  city?: string | null
  destination: string
  freeLabel: string
}) {
  const [imageFailed, setImageFailed] = useState(false)

  useEffect(() => {
    setImageFailed(false)
  }, [spot.image_url])

  const hasPhoto = Boolean(spot.image_url && !imageFailed)
  const cleanedAddress = cleanDisplayAddress(spot.address, spot.name)

  return (
    <div
      data-itinerary-block="true"
      className={`rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)] p-3.5 ${
        hasPhoto
          ? 'grid grid-cols-1 md:grid-cols-[220px_1fr] gap-4 items-center'
          : 'space-y-2'
      }`}
    >
      {hasPhoto && spot.image_url && (
        <div className="h-44 md:h-40 w-full overflow-hidden rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface-featured)]">
          <img
            src={spot.image_url}
            alt={spot.name}
            loading="lazy"
            onError={() => setImageFailed(true)}
            className="h-full w-full object-cover"
          />
        </div>
      )}

      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {spot.start_time && spot.end_time && (
              <span className="rounded-md border border-[var(--miro-blue)]/25 bg-[var(--miro-surface-featured)] px-2 py-0.5 text-[11px] font-semibold text-[var(--miro-blue)] tabular-nums">
                {spot.start_time} – {spot.end_time}
              </span>
            )}
            <strong className="font-medium text-[var(--miro-ink-deep)]">
              📍 {spot.name}
            </strong>
            {(spot.estimated_cost ?? 0) > 0 ? (
              <span className="rounded-full bg-[var(--miro-surface-yellow)] px-2 py-0.5 text-[11px] font-semibold text-[var(--miro-yellow-dark)] tabular-nums">
                ${spot.estimated_cost?.toFixed(0)}
              </span>
            ) : (
              <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                {freeLabel}
              </span>
            )}
          </div>
          <a
            href={googleMapsLink(
              `${spot.name} ${cleanedAddress || city || destination}`,
            )}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-medium text-[var(--miro-blue)] hover:underline"
          >
            Google Maps ↗
          </a>
        </div>

        {cleanedAddress && (
          <div className="text-xs text-[var(--miro-slate)]">
            📍 {cleanedAddress}
          </div>
        )}
        {spot.description && (
          <p className="text-xs text-[var(--miro-ink)]/85 leading-relaxed">
            {spot.description}
          </p>
        )}
      </div>
    </div>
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
  intercityLegs = [],
  onFocusDayOnMap,
  onOpenFullMap,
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
          <span>📅 {t('result.dailyItineraryTitle')}</span>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenFullMap && (
              <Button
                type="button"
                size="sm"
                variant="blue"
                onClick={onOpenFullMap}
              >
                🗺️ {t('result.viewRouteMap', 'View Route Map')}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={toggleAll}
            >
              {allExpanded ? t('result.collapseAll') : t('result.expandAll')}
            </Button>
          </div>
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
              className={`relative overflow-hidden border rounded-2xl bg-[var(--miro-canvas)] transition-all duration-150 has-[>[data-day-header]:hover]:-translate-y-px has-[>[data-day-header]:hover]:shadow-[0_8px_22px_rgba(66,98,255,0.10),0_0_0_1px_rgba(66,98,255,0.12)] dark:has-[>[data-day-header]:hover]:shadow-[0_8px_24px_rgba(91,118,254,0.18),0_0_0_1px_rgba(91,118,254,0.22)] ${
                isRecentlyEdited
                  ? 'border-2 border-[var(--miro-success)] bg-[var(--miro-success-light)]/25'
                  : isFocused
                    ? 'border-2 border-[var(--miro-blue)] bg-[var(--miro-surface-featured)]/30'
                    : 'border-[var(--miro-hairline)] has-[>[data-day-header]:hover]:border-[var(--miro-blue)]/70'
              }`}
            >
              {/* Accessible non-nested header bar */}
              <div
                data-day-header={day.day_index}
                onClick={() => toggleDay(day.day_index)}
                className="group/header flex flex-col md:flex-row md:items-center md:justify-between gap-2 md:gap-4 p-4 cursor-pointer select-none transition-colors duration-150 hover:bg-[var(--miro-surface-featured)]/55 dark:hover:bg-[var(--miro-blue)]/10"
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={(e) => {
                    e.stopPropagation()
                    toggleDay(day.day_index)
                  }}
                  className="flex flex-wrap md:flex-nowrap items-center gap-2.5 text-left flex-1 min-w-0 cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--miro-blue)] focus-visible:ring-offset-2"
                >
                  <span
                    aria-hidden="true"
                    className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-all duration-150 ${
                      isOpen
                        ? 'rotate-90 bg-[var(--miro-blue)] text-white'
                        : 'bg-[var(--miro-surface)] text-[var(--miro-steel)] group-hover/header:bg-[var(--miro-blue)]/15 group-hover/header:text-[var(--miro-blue)]'
                    }`}
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="9 18 15 12 9 6" />
                    </svg>
                  </span>
                  <span className="shrink-0 rounded-full bg-[var(--miro-primary)] px-2.5 py-0.5 text-xs font-semibold text-[var(--miro-on-primary)]">
                    Day {day.day_index}
                  </span>
                  {day.city && (
                    <span className="shrink-0 rounded-full bg-[var(--miro-teal-light)] px-2.5 py-0.5 text-xs font-semibold text-[var(--miro-moss-dark)]">
                      {day.city}
                    </span>
                  )}
                  {isRecentlyEdited && (
                    <span className="shrink-0 rounded-full bg-[var(--miro-success)] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                      ✨ {t('result.updatedBadge')}
                    </span>
                  )}
                  <span
                    title={day.theme || 'Daily Exploration'}
                    className="font-semibold text-[var(--miro-ink-deep)] transition-colors duration-150 group-hover/header:text-[var(--miro-blue)] md:truncate"
                  >
                    {day.theme || 'Daily Exploration'}
                  </span>
                  {!isOpen && (
                    <span
                      aria-hidden="true"
                      className="hidden md:inline-block shrink-0 text-[11px] font-semibold text-[var(--miro-blue)] opacity-0 -translate-x-1 transition-all duration-150 group-hover/header:opacity-100 group-hover/header:translate-x-0 whitespace-nowrap"
                    >
                      {t('result.clickToView', 'Click to view →')}
                    </span>
                  )}
                </button>

                <div className="flex flex-wrap md:flex-nowrap items-center gap-2 text-xs shrink-0">
                  {dayWeather && weatherVisual && (
                    <span
                      title={`Weather in ${day.city || fallbackCity}`}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${weatherVisual.badgeClass}`}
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
                    <span className="rounded-full bg-[var(--miro-surface-yellow)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--miro-yellow-dark)] tabular-nums whitespace-nowrap">
                      ~${dayTotal.toFixed(0)}
                    </span>
                  )}
                  <span className="text-[var(--miro-slate)] transition-colors duration-150 group-hover/header:text-[var(--miro-ink-deep)] tabular-nums whitespace-nowrap">
                    {formatShortDate(day.date) || day.date}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant={isFocused ? 'blue' : 'outline'}
                    disabled={!focusableDays.has(day.day_index)}
                    title={
                      !focusableDays.has(day.day_index)
                        ? t('result.noCoordsTooltip')
                        : isFocused
                          ? t('result.showFullRouteTooltip')
                          : t('result.zoomDayTooltip', { day: day.day_index })
                    }
                    className="h-7 px-3 text-[11px] shrink-0"
                    onClick={(e) => {
                      e.stopPropagation()
                      onFocusDayOnMap(day.day_index)
                    }}
                  >
                    {isFocused ? t('result.focusedMap') : t('result.focusMap')}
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
                  {/* Intercity Transfer Boarding Strip (if departing this day) */}
                  {intercityLegs
                    .filter((leg) => leg.departure_day === day.day_index)
                    .map((leg, legIdx) => {
                      const modeMeta =
                        (leg.mode
                          ? MODE_BADGE[leg.mode.toLowerCase()]
                          : undefined) ?? MODE_BADGE.flight
                      return (
                        <div
                          key={`${day.day_index}-leg-${legIdx}`}
                          data-itinerary-block="true"
                          className="rounded-xl border border-[var(--miro-blue)]/25 bg-[var(--miro-surface-featured)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${modeMeta.style}`}
                            >
                              {modeMeta.emoji} {modeMeta.label}
                            </span>
                            <span className="font-semibold text-[var(--miro-ink-deep)]">
                              {leg.from_city} → {leg.to_city}
                            </span>
                            {leg.estimated_distance_km != null && (
                              <span className="text-[var(--miro-slate)] tabular-nums">
                                · ~{leg.estimated_distance_km.toFixed(0)} km
                              </span>
                            )}
                            {leg.estimated_duration_hours != null && (
                              <span className="text-[var(--miro-slate)] tabular-nums">
                                · ~{leg.estimated_duration_hours.toFixed(1)}h
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            {leg.estimated_cost > 0 && (
                              <span className="rounded-full bg-[var(--miro-canvas)] px-2 py-0.5 text-[11px] font-semibold text-[var(--miro-ink)] tabular-nums">
                                ${leg.estimated_cost.toFixed(0)}
                              </span>
                            )}
                            {leg.notes && (
                              <span className="text-[11px] text-[var(--miro-slate)]">
                                {leg.notes}
                              </span>
                            )}
                          </div>
                        </div>
                      )
                    })}

                  {/* Spots */}
                  {day.spots.map((spot, idx) => (
                    <SpotCard
                      key={`${day.day_index}-spot-${idx}`}
                      spot={spot}
                      city={day.city}
                      destination={itinerary.destination}
                      freeLabel={t('result.free', 'Free')}
                    />
                  ))}

                  {/* Meals */}
                  {day.meals.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.5px] text-[var(--miro-steel)]">
                        🍽️ {t('result.mealsTitle')}
                      </div>
                      <div
                        className={
                          day.meals.length === 1
                            ? 'grid grid-cols-1 gap-2.5'
                            : 'grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-2.5'
                        }
                      >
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
                                  {t('result.mapLink')}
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
                            {cleanDisplayAddress(
                              day.hotel.address,
                              day.hotel.name,
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        {(day.hotel.estimated_cost ?? 0) > 0 && (
                          <span className="font-semibold text-[var(--miro-ink)] tabular-nums">
                            ${day.hotel.estimated_cost?.toFixed(0)}
                            {t('result.perNight')}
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
                          {t('result.mapLink')}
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
                        🚇 {t('result.transitLabel')}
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
                      <strong className="font-semibold">
                        📝 {t('result.notesLabel')}
                      </strong>{' '}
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
