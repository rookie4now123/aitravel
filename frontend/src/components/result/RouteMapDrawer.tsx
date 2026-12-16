import { Suspense, lazy, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import '../../i18n'
import type { TravelLeg } from '../../types'
import type { TripMapPoint } from '../TripRouteMap'

const TripRouteMap = lazy(() => import('../TripRouteMap'))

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
 * Centered full-size solid modal hosting the interactive route & day-by-day map.
 * Uses opaque `--miro-canvas` surface so underlying page content never bleeds through.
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
  const closeButtonRef = useRef<HTMLButtonElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const visiblePinCount = useMemo(() => {
    const filtered = points.filter(
      (pt) =>
        typeof pt.latitude === 'number' &&
        typeof pt.longitude === 'number' &&
        (selectedDay === 'all' || pt.dayIndex === selectedDay),
    )
    return filtered.length
  }, [points, selectedDay])

  useEffect(() => {
    if (!isOpen) {
      return
    }
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeButtonRef.current?.focus()

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousOverflow
      previousFocusRef.current?.focus()
      previousFocusRef.current = null
    }
  }, [isOpen])

  if (!isOpen) {
    return null
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[3px] sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={t('result.interactiveMapTitle')}
      onClick={onClose}
    >
      <div
        className="flex h-[min(780px,88vh)] w-[min(1140px,94vw)] flex-col overflow-hidden rounded-[20px] border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--miro-hairline-soft)] bg-[var(--miro-canvas)] px-6 py-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-[20px] font-medium text-[var(--miro-ink-deep)]">
              🗺️ {t('result.interactiveMapTitle')}
            </h3>
            <span className="rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--miro-slate)] tabular-nums">
              {t('result.pinsVisible', {
                count: visiblePinCount,
                defaultValue: '{{count}} pins visible',
              })}
            </span>
          </div>

          <Button
            ref={closeButtonRef}
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            aria-label={t('common.close', 'Close')}
          >
            ✕ {t('common.close', 'Close')}
          </Button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col p-5">
          <Suspense
            fallback={
              <div
                aria-busy="true"
                className="h-full min-h-[340px] w-full animate-pulse rounded-xl border border-[var(--miro-hairline)] bg-[var(--miro-surface)]"
              />
            }
          >
            <TripRouteMap
              points={points}
              intercityLegs={intercityLegs}
              origin={origin}
              dayCities={dayCities}
              selectedDay={selectedDay}
              onSelectDay={onSelectDay}
              height="100%"
            />
          </Suspense>
        </div>
      </div>
    </div>
  )
}
