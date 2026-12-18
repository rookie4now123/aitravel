import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import '../../i18n'
import type { TravelLeg } from '../../types'
import { LegBookingLink, LegScheduleBadges } from './LegScheduleBadges'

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
        {legs.map((leg, idx) => (
          <div
            key={`${leg.from_city}-${leg.to_city}-${idx}`}
            className="rounded-2xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)] p-4 flex flex-col gap-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <LegScheduleBadges leg={leg} />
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
              <LegBookingLink leg={leg} />
            </div>

            {leg.notes && (
              <p className="text-xs text-[var(--miro-slate)] bg-[var(--miro-canvas)] rounded-xl border border-[var(--miro-hairline-soft)] px-3 py-2">
                {leg.notes}
              </p>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
