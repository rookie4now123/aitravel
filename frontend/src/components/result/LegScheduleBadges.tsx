import { useTranslation } from 'react-i18next'
import '../../i18n'
import type { TravelLeg } from '../../types'
import { MODE_BADGE } from '../../utils/tripFormatters'

export function formatLegFlightCodes(leg: TravelLeg): string | null {
  if (leg.flight_numbers && leg.flight_numbers.length > 0) {
    return leg.flight_numbers.join(' / ')
  }
  return leg.service_number || null
}

type BadgesProps = {
  leg: TravelLeg
  compact?: boolean
}

export function LegScheduleBadges({ leg, compact = false }: BadgesProps) {
  const { t } = useTranslation()
  const meta =
    (leg.mode ? MODE_BADGE[leg.mode.toLowerCase()] : undefined) ??
    MODE_BADGE.flight
  const flightCodes = formatLegFlightCodes(leg)
  const carrierClean = leg.carrier?.trim() || null
  const showCarrierLabel = Boolean(
    carrierClean &&
    (!flightCodes ||
      (carrierClean.toLowerCase() !== flightCodes.toLowerCase() &&
        !(
          carrierClean.length <= 3 &&
          flightCodes.toUpperCase().startsWith(carrierClean.toUpperCase())
        ))),
  )

  const routeText =
    leg.departure_hub && leg.arrival_hub
      ? compact
        ? `${leg.departure_hub} → ${leg.arrival_hub}`
        : `${leg.from_city} (${leg.departure_hub}) → ${leg.to_city} (${leg.arrival_hub})`
      : `${leg.from_city} → ${leg.to_city}`

  const offsetText =
    (leg.arrival_day_offset ?? 0) > 0 ? ` (+${leg.arrival_day_offset})` : ''

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span
        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.style}`}
      >
        {meta.emoji} {meta.label}
      </span>
      {showCarrierLabel && carrierClean && (
        <span className="text-[11px] font-medium text-[var(--miro-slate)]">
          {carrierClean}
        </span>
      )}
      {flightCodes && (
        <span className="rounded-md border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] px-2 py-0.5 text-[11px] font-bold text-[var(--miro-ink-deep)]">
          {flightCodes}
        </span>
      )}
      <span
        className={
          compact
            ? 'font-semibold text-[var(--miro-ink-deep)]'
            : 'font-medium text-base text-[var(--miro-ink-deep)]'
        }
      >
        {routeText}
      </span>
      {!compact && leg.departure_day != null && (
        <span className="rounded-full bg-[var(--miro-primary)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--miro-on-primary)]">
          Day {leg.departure_day}
          {leg.departure_date ? ` · ${leg.departure_date}` : ''}
        </span>
      )}
      {leg.departure_time && leg.arrival_time && (
        <span className="rounded-md bg-[var(--miro-canvas)] px-2 py-0.5 text-xs font-semibold text-[var(--miro-blue)] tabular-nums border border-[var(--miro-hairline-soft)]">
          {leg.departure_time}–{leg.arrival_time}
          {offsetText}
        </span>
      )}
      {leg.stops != null && (
        <span className="rounded-md border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] px-2 py-0.5 text-[11px] font-medium text-[var(--miro-slate)]">
          {leg.stops === 0
            ? t('result.directFlight', 'Direct')
            : t('result.stopsCount', {
                count: leg.stops,
                defaultValue: leg.stops === 1 ? '1 stop' : `${leg.stops} stops`,
              })}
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
  )
}

type BookingLinkProps = {
  leg: TravelLeg
  compact?: boolean
}

export function LegBookingLink({ leg, compact = false }: BookingLinkProps) {
  const { t } = useTranslation()
  if (!leg.booking_url) {
    return null
  }
  const label =
    leg.is_estimated === false
      ? t('result.bookTicket', 'Book / Buy Ticket ↗')
      : t('result.checkLiveFares', 'Check Live Schedule & Fares ↗')

  return (
    <a
      href={leg.booking_url}
      target="_blank"
      rel="noopener noreferrer"
      className={
        leg.is_estimated === false
          ? `inline-flex items-center gap-1 rounded-full bg-[var(--miro-primary)] px-3 ${compact ? 'py-0.5 text-[11px]' : 'py-1 text-xs'} font-semibold text-[var(--miro-on-primary)] hover:opacity-90 transition-opacity`
          : `font-semibold text-[var(--miro-blue)] hover:underline ${compact ? 'text-[11px]' : 'text-xs'}`
      }
    >
      {label}
    </a>
  )
}
