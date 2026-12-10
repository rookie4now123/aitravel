import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import '../../i18n'
import type { Itinerary } from '../../types'
import { prefersReducedMotion } from '../../utils/motion'
import { computeDayBudgets } from '../../utils/tripFormatters'

function useAnimatedNumber(target: number, resetKey: string): number {
  const [display, setDisplay] = useState(target)
  const prevTargetRef = useRef(target)
  const prevKeyRef = useRef(resetKey)

  useEffect(() => {
    // Snap immediately when switching to a different trip or under reduced motion
    if (prevKeyRef.current !== resetKey || prefersReducedMotion()) {
      prevKeyRef.current = resetKey
      prevTargetRef.current = target
      setDisplay(target)
      return
    }

    const from = prevTargetRef.current
    prevTargetRef.current = target
    if (Math.abs(target - from) < 0.01) {
      setDisplay(target)
      return
    }

    const durationMs = 460
    const startTime = performance.now()
    let rafId = 0

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTime) / durationMs)
      const eased = 1 - Math.pow(1 - progress, 3)
      setDisplay(from + (target - from) * eased)
      if (progress < 1) {
        rafId = window.requestAnimationFrame(step)
      } else {
        setDisplay(target)
      }
    }

    rafId = window.requestAnimationFrame(step)
    return () => window.cancelAnimationFrame(rafId)
  }, [target, resetKey])

  return display
}

export function BudgetSummaryCard({ itinerary }: { itinerary: Itinerary }) {
  const { t } = useTranslation()
  const totalPillRef = useRef<HTMLSpanElement | null>(null)
  const prevTotalRef = useRef<{ tripId: string; total: number }>({
    tripId: itinerary.trip_id,
    total: itinerary.estimated_budget,
  })

  const animatedTotal = useAnimatedNumber(
    itinerary.estimated_budget,
    itinerary.trip_id,
  )
  const animatedTickets = useAnimatedNumber(
    itinerary.budget_breakdown.tickets,
    itinerary.trip_id,
  )
  const animatedHotel = useAnimatedNumber(
    itinerary.budget_breakdown.hotel,
    itinerary.trip_id,
  )
  const animatedMeals = useAnimatedNumber(
    itinerary.budget_breakdown.meals,
    itinerary.trip_id,
  )
  const animatedTransport = useAnimatedNumber(
    itinerary.budget_breakdown.transport,
    itinerary.trip_id,
  )

  // Brief emerald pulse on the total pill when an edit updates the budget
  useEffect(() => {
    const prev = prevTotalRef.current
    prevTotalRef.current = {
      tripId: itinerary.trip_id,
      total: itinerary.estimated_budget,
    }
    if (
      prev.tripId === itinerary.trip_id &&
      Math.abs(prev.total - itinerary.estimated_budget) >= 0.01 &&
      !prefersReducedMotion() &&
      totalPillRef.current &&
      typeof totalPillRef.current.animate === 'function'
    ) {
      totalPillRef.current.animate(
        [
          {
            boxShadow: '0 0 0 0 rgba(0, 180, 115, 0.45)',
            transform: 'scale(1.04)',
          },
          {
            boxShadow: '0 0 0 12px rgba(0, 180, 115, 0)',
            transform: 'scale(1)',
          },
        ],
        { duration: 650, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' },
      )
    }
  }, [itinerary.trip_id, itinerary.estimated_budget])

  const budgetItems = [
    { label: t('result.tickets'), value: `$${animatedTickets.toFixed(0)}` },
    { label: t('result.accommodation'), value: `$${animatedHotel.toFixed(0)}` },
    { label: t('result.meals'), value: `$${animatedMeals.toFixed(0)}` },
    {
      label:
        itinerary.intercity_legs.length > 0
          ? t('result.transportWithIntercity')
          : t('result.transportation'),
      value: `$${animatedTransport.toFixed(0)}`,
    },
  ]

  return (
    <Card id="sec-budget" className="border-[var(--miro-hairline)]">
      <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span>💰 {t('result.budgetDetails')}</span>
          <span
            ref={totalPillRef}
            className="rounded-full border-2 border-[var(--miro-blue)] bg-[var(--miro-surface-featured)] px-4 py-1 text-sm font-semibold text-[var(--miro-blue)] tabular-nums"
          >
            {t('result.estTotal', {
              amount: animatedTotal.toFixed(2),
              days: itinerary.days.length,
            })}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-5">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {budgetItems.map((item) => (
            <div
              key={item.label}
              className="text-center p-4 bg-[var(--miro-surface)] border border-[var(--miro-hairline-soft)] rounded-2xl"
            >
              <div className="text-xs font-medium text-[var(--miro-slate)]">
                {item.label}
              </div>
              <div className="text-2xl font-medium tracking-tight mt-1.5 text-[var(--miro-ink-deep)] tabular-nums">
                {item.value}
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

export function DayExpensesCard({ itinerary }: { itinerary: Itinerary }) {
  const { t } = useTranslation()
  const dayBudgetItems = useMemo(
    () => computeDayBudgets(itinerary),
    [itinerary],
  )

  return (
    <Card id="sec-expenses" className="border-[var(--miro-hairline)]">
      <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
        <CardTitle>🧾 {t('result.sections.dayByDayExpenses')}</CardTitle>
      </CardHeader>
      <CardContent className="pt-5">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {dayBudgetItems.map((item) => (
            <div
              key={item.key}
              className="p-4 border border-[var(--miro-hairline)] rounded-2xl bg-[var(--miro-surface-soft)]"
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-1.5">
                  <span className="rounded-full bg-[var(--miro-primary)] px-2.5 py-0.5 text-xs font-semibold text-[var(--miro-on-primary)]">
                    {item.title}
                  </span>
                  {item.city && (
                    <span className="rounded-full bg-[var(--miro-teal-light)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--miro-moss-dark)]">
                      {item.city}
                    </span>
                  )}
                </div>
              </div>
              <div className="text-xs font-medium text-[var(--miro-slate)] mb-3 truncate">
                {item.subtitle}
              </div>
              <div className="space-y-1.5 text-xs text-[var(--miro-ink)] tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[var(--miro-slate)]">Tickets</span>
                  <strong className="font-medium">
                    ${item.tickets.toFixed(0)}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--miro-slate)]">Meals</span>
                  <strong className="font-medium">
                    ${item.meals.toFixed(0)}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--miro-slate)]">Transport</span>
                  <strong className="font-medium">
                    ${item.transport.toFixed(0)}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--miro-slate)]">Hotel</span>
                  <strong className="font-medium">
                    ${item.hotel.toFixed(0)}
                  </strong>
                </div>
                <div className="flex justify-between border-t border-[var(--miro-hairline)] pt-2 font-semibold text-sm text-[var(--miro-blue)]">
                  <span>Day Total</span>
                  <span>${item.total.toFixed(0)}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}
