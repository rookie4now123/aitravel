import { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Itinerary } from "../../types";
import { computeDayBudgets } from "../../utils/tripFormatters";

export function BudgetSummaryCard({ itinerary }: { itinerary: Itinerary }) {
  const budgetItems = useMemo(() => {
    const b = itinerary.budget_breakdown;
    return [
      { label: "Attraction Tickets", value: `$${b.tickets.toFixed(0)}` },
      { label: "Accommodation", value: `$${b.hotel.toFixed(0)}` },
      { label: "Meals", value: `$${b.meals.toFixed(0)}` },
      {
        label:
          itinerary.intercity_legs.length > 0
            ? "Transport (Local + Inter-City)"
            : "Transportation",
        value: `$${b.transport.toFixed(0)}`,
      },
    ];
  }, [itinerary]);

  return (
    <Card id="sec-budget">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span>💰 Budget Details</span>
          <span className="text-base font-extrabold text-blue-700">
            Est. Total: ${itinerary.estimated_budget.toFixed(2)} (
            {itinerary.days.length}d)
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {budgetItems.map((item) => (
            <div
              key={item.label}
              className="text-center p-3.5 bg-slate-50 border rounded-xl"
            >
              <div className="text-xs text-slate-500">{item.label}</div>
              <div className="text-lg font-bold mt-1">{item.value}</div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

export function DayExpensesCard({ itinerary }: { itinerary: Itinerary }) {
  const dayBudgetItems = useMemo(() => computeDayBudgets(itinerary), [itinerary]);

  return (
    <Card id="sec-expenses">
      <CardHeader>
        <CardTitle>🧾 Day-by-Day Expenses</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {dayBudgetItems.map((item) => (
            <div key={item.key} className="p-4 border rounded-xl bg-white">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-1.5">
                  <span className="rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-bold text-white">
                    {item.title}
                  </span>
                  {item.city && (
                    <span className="rounded-full bg-blue-50 border border-blue-200 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                      {item.city}
                    </span>
                  )}
                </div>
              </div>
              <div className="text-xs font-medium text-slate-600 mb-2 truncate">
                {item.subtitle}
              </div>
              <div className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span>Tickets</span>
                  <strong>${item.tickets.toFixed(0)}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Meals</span>
                  <strong>${item.meals.toFixed(0)}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Transport</span>
                  <strong>${item.transport.toFixed(0)}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Hotel</span>
                  <strong>${item.hotel.toFixed(0)}</strong>
                </div>
                <div className="flex justify-between border-t pt-1 font-bold text-sm">
                  <span>Day Total</span>
                  <span>${item.total.toFixed(0)}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
