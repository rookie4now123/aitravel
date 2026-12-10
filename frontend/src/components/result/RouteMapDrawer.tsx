import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import '../../i18n'
import type { TravelLeg } from '../../types'
import TripRouteMap from '../TripRouteMap'
import type { TripMapPoint } from '../TripRouteMap'

type Props = {
  isOpen: boolean
  onClose: () => void
  points: TripMapPoint[]
  intercityLegs?: TravelLeg[]
  origin?: string | null
  dayCities?: Record<number, string>
  selectedDay: number | 'all'
  onSelectDay: (day: number | 'all') => void
}

/**
 * On-demand slide-over drawer hosting the interactive route & day-by-day map.
 * Keeping the map in an overlay frees the full viewport width for the itinerary cards.
 */
export function RouteMapDrawer({
  isOpen,
  onClose,
  points,
  intercityLegs = [],
  origin,
  dayCities,
  selectedDay,
  onSelectDay,
}: Props) {
  const { t } = useTranslation()

  useEffect(() => {
    if (!isOpen) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, onClose])

  if (!isOpen) {
    return null
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={t('result.interactiveMapTitle')}
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-[780px] flex-col border-l border-[var(--miro-hairline)] bg-[var(--miro-card)] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--miro-hairline-soft)] px-6 py-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-[20px] font-medium text-[var(--miro-ink-deep)]">
              🗺️ {t('result.interactiveMapTitle')}
            </h3>
            <span className="rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--miro-slate)]">
              {t('result.liveCanvas')}
            </span>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            aria-label={t('common.close', 'Close')}
          >
            ✕ {t('common.close', 'Close')}
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <TripRouteMap
            points={points}
            intercityLegs={intercityLegs}
            origin={origin}
            dayCities={dayCities}
            selectedDay={selectedDay}
            onSelectDay={onSelectDay}
            height="clamp(360px, calc(100vh - 230px), 680px)"
          />
        </div>
      </div>
    </div>
  )
}
