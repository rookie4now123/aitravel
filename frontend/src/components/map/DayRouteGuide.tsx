import { useTranslation } from 'react-i18next'
import type { DayWaypoint } from '../../utils/mapGeometry'
import { buildGoogleMapsDayUrl } from '../../utils/navigationLinks'
import {
  formatDistance,
  formatDuration,
  googleMapsDirectionsUrl,
} from '../../utils/streetRouting'
import type { LandTravelMode, RoutedLeg } from '../../utils/streetRouting'

type Props = {
  activeDay: number
  waypoints: DayWaypoint[]
  dayRoutedLegs: RoutedLeg[]
  effectiveLandMode: LandTravelMode
  routingLoading: boolean
  highlightedLegIdx: number | null
  expandedGuideLegIdx: number | null
  fillHeight?: boolean
  onSelectLeg: (idx: number, routed: RoutedLeg | undefined) => void
  onToggleExpand: (idx: number) => void
}

export default function DayRouteGuide({
  activeDay,
  waypoints,
  dayRoutedLegs,
  effectiveLandMode,
  routingLoading,
  highlightedLegIdx,
  expandedGuideLegIdx,
  fillHeight = false,
  onSelectLeg,
  onToggleExpand,
}: Props) {
  const { t } = useTranslation()
  const fullDayGoogleUrl = buildGoogleMapsDayUrl(
    waypoints.map((wp) => ({
      name: wp.name,
      latitude: wp.coord[0],
      longitude: wp.coord[1],
    })),
    effectiveLandMode === 'car' ? 'driving' : 'walking',
  )

  const iconFor = (wp: DayWaypoint) =>
    wp.kind === 'hotel'
      ? '🏨'
      : wp.kind === 'meal'
        ? '🍽️'
        : `${wp.spotNumber ?? '📍'}.`

  return (
    <aside
      className={`flex min-h-0 flex-col rounded-xl border border-[var(--miro-hairline)] bg-[var(--miro-surface)] overflow-hidden ${
        fillHeight ? 'max-h-[260px] lg:max-h-none' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--miro-hairline-soft)] px-3.5 py-2.5 text-xs font-semibold text-[var(--miro-ink-deep)]">
        <span>
          🧭 Day {activeDay} Guide ({waypoints.length - 1} hops)
        </span>
        <div className="flex items-center gap-2">
          {routingLoading && (
            <span className="font-normal text-[var(--miro-slate)]">
              Routing…
            </span>
          )}
          {fullDayGoogleUrl && (
            <a
              href={fullDayGoogleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--miro-blue)] hover:bg-[var(--miro-surface-featured)]"
            >
              {t('result.fullDayRoute', 'Full Day ↗')}
            </a>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-[var(--miro-hairline-soft)]">
        {waypoints.slice(0, -1).map((fromWp, idx) => {
          const toWp = waypoints[idx + 1]
          const routed = dayRoutedLegs.at(idx)
          const isExpanded = expandedGuideLegIdx === idx
          const isSelected = highlightedLegIdx === idx

          return (
            <div
              key={`${fromWp.key}-${toWp.key}`}
              className={`p-3 text-xs space-y-2 transition-colors ${
                isSelected
                  ? 'bg-[var(--miro-surface-featured)]'
                  : 'bg-[var(--miro-canvas)]/70'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onSelectLeg(idx, routed)
                    onToggleExpand(idx)
                  }}
                  className="min-w-0 flex-1 text-left space-y-1 cursor-pointer"
                >
                  <div className="font-semibold text-[var(--miro-ink-deep)] leading-snug">
                    {iconFor(fromWp)} {fromWp.name} → {iconFor(toWp)}{' '}
                    {toWp.name}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--miro-slate)]">
                    {routed ? (
                      <>
                        <span className="rounded-full bg-[var(--miro-teal-light)] px-2 py-0.5 font-semibold text-[var(--miro-moss-dark)]">
                          {effectiveLandMode === 'car' ? '🚗' : '🚶'}{' '}
                          {formatDuration(routed.durationSeconds)} ·{' '}
                          {formatDistance(routed.distanceMeters)}
                        </span>
                        <span>
                          {isExpanded ? 'Hide turns ▴' : 'Turn-by-turn ▾'}
                        </span>
                      </>
                    ) : (
                      <span>Direct line preview</span>
                    )}
                  </div>
                </button>

                <a
                  href={googleMapsDirectionsUrl(
                    fromWp.coord,
                    toWp.coord,
                    effectiveLandMode,
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] px-2.5 py-1 text-[11px] font-semibold text-[var(--miro-blue)] hover:bg-[var(--miro-surface-featured)]"
                >
                  Navigate ↗
                </a>
              </div>

              {isExpanded && routed && routed.steps.length > 0 && (
                <ol className="space-y-1 border-t border-[var(--miro-hairline-soft)] pt-2 pl-4 list-decimal text-[11px] text-[var(--miro-slate)]">
                  {routed.steps.map((s, sIdx) => (
                    <li key={sIdx} className="leading-snug">
                      <span className="text-[var(--miro-ink)]">
                        {s.instruction}
                      </span>
                      {s.distanceMeters > 0 && (
                        <span className="ml-1 opacity-75">
                          ({formatDistance(s.distanceMeters)})
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )
        })}
      </div>
    </aside>
  )
}
