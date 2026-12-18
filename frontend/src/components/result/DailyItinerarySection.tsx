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
import type { Itinerary, TravelLeg, WeatherForecastResponse } from '../../types'
import {
  getAccordionTransitionTiming,
  prefersReducedMotion,
} from '../../utils/motion'
import { computeDayBudgets, findDayWeather } from '../../utils/tripFormatters'
import DayCard from './DayCard'

const EMPTY_LEGS: TravelLeg[] = []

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
  const expandedDaysRef = useRef(expandedDays)
  expandedDaysRef.current = expandedDays
  const activeAnimationsRef = useRef<Set<Animation>>(new Set())
  const pendingTransitionRef = useRef<{
    prevTops: Map<number, number>
    openedDays: Set<number>
  } | null>(null)

  const registerCardRef = useCallback(
    (dayIndex: number, el: HTMLDivElement | null) => {
      if (el) {
        dayCardRefs.current.set(dayIndex, el)
      } else {
        dayCardRefs.current.delete(dayIndex)
      }
    },
    [],
  )

  const registerBodyRef = useCallback(
    (dayIndex: number, el: HTMLDivElement | null) => {
      if (el) {
        dayBodyRefs.current.set(dayIndex, el)
      } else {
        dayBodyRefs.current.delete(dayIndex)
      }
    },
    [],
  )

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

  const { departingLegsByDay, arrivingLegsByDay } = useMemo(() => {
    const depMap = new Map<number, TravelLeg[]>()
    const arrMap = new Map<number, TravelLeg[]>()
    for (const leg of intercityLegs) {
      if (leg.departure_day == null) {
        continue
      }
      const existingDep = depMap.get(leg.departure_day)
      if (existingDep) {
        existingDep.push(leg)
      } else {
        depMap.set(leg.departure_day, [leg])
      }
      const offset = leg.arrival_day_offset ?? 0
      if (offset > 0) {
        const arrivalDay = leg.departure_day + offset
        const existingArr = arrMap.get(arrivalDay)
        if (existingArr) {
          existingArr.push(leg)
        } else {
          arrMap.set(arrivalDay, [leg])
        }
      }
    }
    return { departingLegsByDay: depMap, arrivingLegsByDay: arrMap }
  }, [intercityLegs])

  const allExpanded =
    itinerary.days.length > 0 &&
    itinerary.days.every((d) => expandedDays.has(d.day_index))

  const captureDayPositions = useCallback((openedDays: number[]) => {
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
  }, [])

  const toggleDay = useCallback(
    (dayIndex: number) => {
      const isOpening = !expandedDaysRef.current.has(dayIndex)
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
    },
    [captureDayPositions],
  )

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
  const freeLabel = t('result.free', 'Free')
  const clickToViewLabel = t('result.clickToView', 'Click to view →')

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
          const dayWeather = findDayWeather(
            weatherByCity,
            day.city,
            day.date,
            fallbackCity,
          )
          return (
            <DayCard
              key={day.day_index}
              day={day}
              destination={itinerary.destination}
              fallbackCity={fallbackCity}
              dayWeather={dayWeather}
              dayTotal={dayTotalsMap.get(day.day_index) ?? 0}
              isOpen={expandedDays.has(day.day_index)}
              isFocused={selectedMapDay === day.day_index}
              isRecentlyEdited={recentEditedDay === day.day_index}
              isFocusable={focusableDays.has(day.day_index)}
              departingLegs={
                departingLegsByDay.get(day.day_index) ?? EMPTY_LEGS
              }
              arrivingLegs={arrivingLegsByDay.get(day.day_index) ?? EMPTY_LEGS}
              freeLabel={freeLabel}
              clickToViewLabel={clickToViewLabel}
              onToggleDay={toggleDay}
              onFocusDayOnMap={onFocusDayOnMap}
              onCardRef={registerCardRef}
              onBodyRef={registerBodyRef}
            />
          )
        })}
      </CardContent>
    </Card>
  )
}
