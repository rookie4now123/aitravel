import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import '../../i18n'
import type { TravelLeg } from '../../types'
import { MODE_BADGE } from '../../utils/tripFormatters'

type Props = {
  legs: TravelLeg[]
}

export default function IntercityLegsSection({ legs }: Props) {
  const { t } = useTranslation()
  if (legs.length === 0) {
    return null
  }

  return (
    <Card id="sec-legs" className="border-[var(--miro-hairline)]">
      <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
        <CardTitle className="flex items-center justify-between">
          <span>🛫 {t('result.intercityLegsTitle')}</span>
          <span className="rounded-full bg-[var(--miro-surface)] border border-[var(--miro-hairline)] px-3 py-0.5 text-xs font-semibold text-[var(--miro-slate)]">
            {t('result.legsCount', { count: legs.length })}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 pt-5">
        {legs.map((leg, idx) => {
          const meta =
            (leg.mode ? MODE_BADGE[leg.mode.toLowerCase()] : undefined) ??
            MODE_BADGE.flight
          return (
            <div
              key={`${leg.from_city}-${leg.to_city}-${idx}`}
              className="rounded-2xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)] p-4 flex flex-col gap-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full border px-3 py-0.5 text-xs font-semibold ${meta.style}`}
                  >
                    {meta.emoji} {meta.label}
                  </span>
                  {leg.service_number && (
                    <span className="rounded-md border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] px-2 py-0.5 text-xs font-bold text-[var(--miro-ink-deep)]">
                      {leg.service_number}
                    </span>
                  )}
                  <span className="font-medium text-base text-[var(--miro-ink-deep)]">
                    {leg.departure_hub && leg.arrival_hub
                      ? `${leg.from_city} (${leg.departure_hub}) → ${leg.to_city} (${leg.arrival_hub})`
                      : `${leg.from_city} → ${leg.to_city}`}
                  </span>
                  {leg.departure_day != null && (
                    <span className="rounded-full bg-[var(--miro-primary)] text-[var(--miro-on-primary)] px-2.5 py-0.5 text-[11px] font-semibold">
                      Day {leg.departure_day}
                      {leg.departure_date ? ` · ${leg.departure_date}` : ''}
                    </span>
                  )}
                  {leg.departure_time && leg.arrival_time && (
                    <span className="rounded-md bg-[var(--miro-surface-featured)] px-2 py-0.5 text-xs font-semibold text-[var(--miro-blue)] tabular-nums">
                      {leg.departure_time} – {leg.arrival_time}
                      {(leg.arrival_day_offset ?? 0) > 0
                        ? ` (+${leg.arrival_day_offset})`
                        : ''}
                    </span>
                  )}
                  {leg.is_estimated === false ? (
                    <span className="rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      {t('result.verifiedSchedule', 'Verified schedule')}
                    </span>
                  ) : (
                    leg.is_estimated === true && (
                      <span className="rounded-full bg-[var(--miro-surface-yellow)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--miro-yellow-dark)]">
                        {t('result.estimatedSchedule', 'Estimated window')}
                      </span>
                    )
                  )}
                </div>
                <div className="text-sm font-semibold text-[var(--miro-blue)]">
                  ${leg.estimated_cost.toFixed(0)} group est.
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--miro-slate)]">
                <div className="flex flex-wrap gap-3">
                  {leg.estimated_distance_km != null && (
                    <span>
                      Distance: ~{leg.estimated_distance_km.toFixed(0)} km
                    </span>
                  )}
                  {leg.estimated_duration_hours != null && (
                    <span>
                      Duration: ~{leg.estimated_duration_hours.toFixed(1)} h
                    </span>
                  )}
                </div>
                {leg.booking_url && (
                  <a
                    href={leg.booking_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-[var(--miro-blue)] hover:underline"
                  >
                    {t('result.checkLiveFares')}
                  </a>
                )}
              </div>

              {leg.notes && (
                <p className="text-xs text-[var(--miro-slate)] bg-[var(--miro-canvas)] rounded-xl border border-[var(--miro-hairline-soft)] px-3 py-2">
                  {leg.notes}
                </p>
              )}
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
