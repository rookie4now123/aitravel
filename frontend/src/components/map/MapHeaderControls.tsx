import { Button } from '@/components/ui/button'
import {
  SegmentedPillGroup,
  useSegmentedPillItem,
} from '@/components/ui/SegmentedPillGroup'
import type { LandTravelMode } from '../../utils/streetRouting'

function MapDayPill({
  value,
  label,
  onClick,
}: {
  value: string
  label: string
  onClick: () => void
}) {
  const { ref, isActive, fallbackClassName, onPointerDown, onKeyDown } =
    useSegmentedPillItem(value)

  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={isActive}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onClick={onClick}
      className={`relative z-10 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors duration-150 cursor-pointer ${
        isActive
          ? 'text-white'
          : 'text-[var(--miro-steel)] hover:text-[var(--miro-ink)]'
      } ${fallbackClassName}`}
    >
      {label}
    </button>
  )
}

type Props = {
  activeDay: number | 'all'
  validLegsCount: number
  dayTabs: Array<[number, string]>
  effectiveLandMode: LandTravelMode
  hasDayHops: boolean
  showRouteGuide: boolean
  onSelectDay: (val: number | 'all') => void
  onSetLandMode: (mode: LandTravelMode) => void
  onToggleRouteGuide: () => void
  onRecenter: () => void
}

export default function MapHeaderControls({
  activeDay,
  validLegsCount,
  dayTabs,
  effectiveLandMode,
  hasDayHops,
  showRouteGuide,
  onSelectDay,
  onSetLandMode,
  onToggleRouteGuide,
  onRecenter,
}: Props) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <SegmentedPillGroup
        value={String(activeDay)}
        role="group"
        aria-label="Route day filter"
        className="flex-wrap gap-1 rounded-2xl border border-[var(--miro-hairline)] bg-[var(--miro-surface)] p-1"
        pillClassName="bg-[var(--miro-blue)]"
      >
        <MapDayPill
          value="all"
          label={`Full Route${validLegsCount > 0 ? ` (${validLegsCount} legs)` : ''}`}
          onClick={() => onSelectDay('all')}
        />
        {dayTabs.map(([dayIdx, label]) => (
          <MapDayPill
            key={dayIdx}
            value={String(dayIdx)}
            label={label}
            onClick={() => onSelectDay(dayIdx)}
          />
        ))}
      </SegmentedPillGroup>

      <div className="flex flex-wrap items-center gap-1.5">
        {hasDayHops && (
          <>
            <div
              className="inline-flex rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] p-0.5 text-xs"
              role="group"
              aria-label="Local route mode"
            >
              <button
                type="button"
                aria-pressed={effectiveLandMode === 'foot'}
                onClick={() => onSetLandMode('foot')}
                className={`rounded-full px-2.5 py-1 font-medium transition cursor-pointer ${
                  effectiveLandMode === 'foot'
                    ? 'bg-[var(--miro-teal)] text-white'
                    : 'text-[var(--miro-slate)] hover:text-[var(--miro-ink)]'
                }`}
              >
                🚶 Walk
              </button>
              <button
                type="button"
                aria-pressed={effectiveLandMode === 'car'}
                onClick={() => onSetLandMode('car')}
                className={`rounded-full px-2.5 py-1 font-medium transition cursor-pointer ${
                  effectiveLandMode === 'car'
                    ? 'bg-[var(--miro-blue)] text-white'
                    : 'text-[var(--miro-slate)] hover:text-[var(--miro-ink)]'
                }`}
              >
                🚗 Drive
              </button>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onToggleRouteGuide}
            >
              {showRouteGuide ? 'Hide Guide' : 'Route Guide'}
            </Button>
          </>
        )}
        <Button type="button" size="sm" variant="outline" onClick={onRecenter}>
          Recenter
        </Button>
      </div>
    </div>
  )
}
