import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { DayPlan, TravelLeg, WeatherForecastDay } from '../../types'
import {
  MODE_BADGE,
  formatShortDate,
  googleMapsLink,
} from '../../utils/tripFormatters'
import { getWeatherVisual } from '../../utils/weatherVisuals'
import SpotCard, { cleanDisplayAddress } from './SpotCard'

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

type Props = {
  day: DayPlan
  destination: string
  fallbackCity: string
  dayWeather: WeatherForecastDay | null
  dayTotal: number
  isOpen: boolean
  isFocused: boolean
  isRecentlyEdited: boolean
  isFocusable: boolean
  departingLegs: TravelLeg[]
  arrivingLegs?: TravelLeg[]
  freeLabel: string
  clickToViewLabel: string
  onToggleDay: (dayIndex: number) => void
  onFocusDayOnMap: (dayIndex: number) => void
  onCardRef: (dayIndex: number, el: HTMLDivElement | null) => void
  onBodyRef: (dayIndex: number, el: HTMLDivElement | null) => void
}

const DayCard = memo(function DayCard({
  day,
  destination,
  fallbackCity,
  dayWeather,
  dayTotal,
  isOpen,
  isFocused,
  isRecentlyEdited,
  isFocusable,
  departingLegs,
  arrivingLegs = [],
  freeLabel,
  clickToViewLabel,
  onToggleDay,
  onFocusDayOnMap,
  onCardRef,
  onBodyRef,
}: Props) {
  const { t } = useTranslation()
  const weatherVisual = dayWeather
    ? getWeatherVisual(dayWeather.day_weather)
    : null

  return (
    <div
      ref={(el) => onCardRef(day.day_index, el)}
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
        onClick={() => onToggleDay(day.day_index)}
        className="group/header flex flex-col md:flex-row md:items-center md:justify-between gap-2 md:gap-4 p-4 cursor-pointer select-none transition-colors duration-150 hover:bg-[var(--miro-surface-featured)]/55 dark:hover:bg-[var(--miro-blue)]/10"
      >
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={(e) => {
            e.stopPropagation()
            onToggleDay(day.day_index)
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
              {clickToViewLabel}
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
                {dayWeather.day_temp || '-'}°/{dayWeather.night_temp || '-'}°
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
            disabled={!isFocusable}
            title={
              !isFocusable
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
          ref={(el) => onBodyRef(day.day_index, el)}
          data-day-body={day.day_index}
          className="px-4 pb-4 pt-3 border-t border-[var(--miro-hairline-soft)] space-y-3 text-sm"
        >
          {arrivingLegs.map((leg, legIdx) => {
            const modeMeta =
              (leg.mode ? MODE_BADGE[leg.mode.toLowerCase()] : undefined) ??
              MODE_BADGE.flight
            const routeText =
              leg.departure_hub && leg.arrival_hub
                ? `${leg.departure_hub} → ${leg.arrival_hub}`
                : `${leg.from_city} → ${leg.to_city}`
            return (
              <div
                key={`${day.day_index}-arr-${legIdx}`}
                data-itinerary-block="true"
                className="rounded-xl border border-emerald-500/30 bg-emerald-500/8 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-emerald-600/30 bg-[var(--miro-canvas)] px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    🛬{' '}
                    {t('result.arrivingLeg', {
                      time: leg.arrival_time || '',
                      defaultValue: leg.arrival_time
                        ? `Arrives ${leg.arrival_time}`
                        : 'Arrival',
                    })}
                  </span>
                  <span className="font-semibold text-[var(--miro-ink-deep)]">
                    {leg.service_number
                      ? `${modeMeta.emoji} ${leg.service_number} · ${routeText}`
                      : routeText}
                  </span>
                  {leg.departure_date && (
                    <span className="text-[var(--miro-slate)] tabular-nums">
                      · from {leg.from_city} ({leg.departure_date})
                    </span>
                  )}
                </div>
                {leg.arrival_hub && (
                  <span className="text-[11px] font-medium text-[var(--miro-slate)]">
                    {leg.arrival_hub} Airport/Station
                  </span>
                )}
              </div>
            )
          })}

          {departingLegs.map((leg, legIdx) => {
            const modeMeta =
              (leg.mode ? MODE_BADGE[leg.mode.toLowerCase()] : undefined) ??
              MODE_BADGE.flight
            const routeText =
              leg.departure_hub && leg.arrival_hub
                ? `${leg.departure_hub} → ${leg.arrival_hub}`
                : `${leg.from_city} → ${leg.to_city}`
            const offsetText =
              (leg.arrival_day_offset ?? 0) > 0
                ? ` (+${leg.arrival_day_offset})`
                : ''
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
                  {leg.service_number && (
                    <span className="rounded-md bg-[var(--miro-canvas)] px-2 py-0.5 text-[11px] font-bold text-[var(--miro-ink-deep)] border border-[var(--miro-hairline)]">
                      {leg.service_number}
                    </span>
                  )}
                  <span className="font-semibold text-[var(--miro-ink-deep)]">
                    {routeText}
                  </span>
                  {leg.departure_time && leg.arrival_time && (
                    <span className="rounded-md bg-[var(--miro-canvas)] px-2 py-0.5 text-[11px] font-semibold text-[var(--miro-blue)] tabular-nums">
                      {leg.departure_time}–{leg.arrival_time}
                      {offsetText}
                    </span>
                  )}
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
                  {leg.is_estimated === false ? (
                    <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                      {t('result.verifiedSchedule', 'Verified schedule')}
                    </span>
                  ) : (
                    leg.is_estimated === true && (
                      <span className="rounded-full bg-[var(--miro-surface-yellow)] px-2 py-0.5 text-[10px] font-semibold text-[var(--miro-yellow-dark)]">
                        {t('result.estimatedSchedule', 'Estimated window')}
                      </span>
                    )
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

          {day.spots.map((spot, idx) => (
            <SpotCard
              key={`${day.day_index}-spot-${idx}`}
              spot={spot}
              city={day.city}
              destination={destination}
              freeLabel={freeLabel}
            />
          ))}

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
                            `${m.name} ${day.city || destination}`,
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
                    {cleanDisplayAddress(day.hotel.address, day.hotel.name)}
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
                    `${day.hotel.name} ${day.hotel.address || day.city || destination}`,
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

          {day.transport.length > 0 && (
            <div
              data-itinerary-block="true"
              className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--miro-slate)]"
            >
              <strong className="font-medium text-[var(--miro-ink)]">
                🚇 {t('result.transitLabel')}
              </strong>
              {day.transport.map((tr, idx) => {
                const routeRoute =
                  tr.from_place && tr.to_place
                    ? ` · ${tr.from_place} → ${tr.to_place}`
                    : ''
                return (
                  <span
                    key={`${day.day_index}-tr-${idx}`}
                    className="rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-2.5 py-0.5 text-[11px]"
                  >
                    {tr.distance_km != null
                      ? `${tr.mode}${routeRoute} (${tr.distance_km.toFixed(1)} km / ${tr.estimated_minutes ?? 0} min)`
                      : `${tr.mode}${routeRoute}${tr.duration ? ` (${tr.duration})` : ''}`}
                  </span>
                )
              })}
            </div>
          )}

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
})

export default DayCard
