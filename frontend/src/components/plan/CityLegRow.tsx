import { memo } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export type StopDraft = {
  id: string
  city: string
  days: string
}

type Props = {
  stop: StopDraft
  index: number
  isFirst: boolean
  isLast: boolean
  canReorder: boolean
  onCityChange: (stopId: string, value: string) => void
  onDaysChange: (stopId: string, value: string) => void
  onMove: (index: number, direction: -1 | 1) => void
  onRemove: (stopId: string) => void
  onRowRef: (stopId: string, el: HTMLDivElement | null) => void
}

const CityLegRow = memo(function CityLegRow({
  stop,
  index,
  isFirst,
  isLast,
  canReorder,
  onCityChange,
  onDaysChange,
  onMove,
  onRemove,
  onRowRef,
}: Props) {
  return (
    <div
      ref={(el) => onRowRef(stop.id, el)}
      data-stop-id={stop.id}
      className="grid grid-cols-1 md:grid-cols-[1fr_140px_auto] gap-2.5 items-center"
    >
      <Input
        value={stop.city}
        placeholder={`Stop ${index + 1} city (e.g., Miami, Tokyo, Krakow)`}
        onChange={(e) => onCityChange(stop.id, e.target.value)}
      />
      <Input
        type="number"
        min={1}
        max={30}
        value={stop.days}
        placeholder="Days (auto)"
        onChange={(e) => onDaysChange(stop.id, e.target.value)}
      />
      <div className="flex items-center gap-1.5">
        {canReorder && (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isFirst}
              title="Move stop up"
              onClick={() => onMove(index, -1)}
            >
              ↑
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isLast}
              title="Move stop down"
              onClick={() => onMove(index, 1)}
            >
              ↓
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onRemove(stop.id)}
            >
              Remove
            </Button>
          </>
        )}
      </div>
    </div>
  )
})

export default CityLegRow
