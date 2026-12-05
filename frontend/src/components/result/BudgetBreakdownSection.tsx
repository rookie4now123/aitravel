import { useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { Itinerary } from '../../types'
import { computeDayBudgets } from '../../utils/tripFormatters'

export function BudgetSummaryCard({ itinerary }: { itinerary: Itinerary }) {
  const budgetItems = useMemo(() => {
    const b = itinerary.budget_breakdown
    return [
      { label: 'Attraction Tickets', value: `$${b.tickets.toFixed(0)}` },
      { label: 'Accommodation', value: `$${b.hotel.toFixed(0)}` },
      { label: 'Meals', value: `$${b.meals.toFixed(0)}` },
      {
        label:
          itinerary.intercity_legs.length > 0
            ? 'Transport (Local + Inter-City)'
            : 'Transportation',
        value: `$${b.transport.toFixed(0)}`,
      },
    ]
  }, [itinerary])

  return (
    <Card id="sec-budget" className="border-[var(--miro-hairline)]">
      <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span>💰 Budget Details</span>
          <span className="rounded-full border-2 border-[var(--miro-blue)] bg-[var(--miro-surface-featured)] px-4 py-1 text-sm font-semibold text-[var(--miro-blue)]">
            Est. Total: ${itinerary.estimated_budget.toFixed(2)} (
            {itinerary.days.length}d)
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
              <div className="text-2xl font-medium tracking-tight mt-1.5 text-[var(--miro-ink-deep)]">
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
  const dayBudgetItems = useMemo(
    () => computeDayBudgets(itinerary),
    [itinerary],
  )

  return (
    <Card id="sec-expenses" className="border-[var(--miro-hairline)]">
      <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
        <CardTitle>🧾 Day-by-Day Expenses</CardTitle>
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
              <div className="space-y-1.5 text-xs text-[var(--miro-ink)]">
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
