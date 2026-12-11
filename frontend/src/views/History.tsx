import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import '../i18n'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { deleteTrip, getTripDetail, listTrips } from '../services/api'
import type { Itinerary, TripSummaryItem } from '../types'
import { buildGridReflowKeyframes, getGridReflowTiming } from '../utils/motion'
import type { CardExpansionOrigin, GridRectSnapshot } from '../utils/motion'
import { formatTimestamp } from '../utils/tripFormatters'

export const CARD_PASTEL_ACCENTS = [
  'bg-[#ffd02f]',
  'bg-[#0fbcb0]',
  'bg-[#ffd8f4]',
  'bg-[#ff9999]',
  'bg-[#4262ff]',
]

function getTripAccentClass(tripId: string): string {
  let hash = 0
  for (let i = 0; i < tripId.length; i += 1) {
    hash = (hash * 31 + tripId.charCodeAt(i)) | 0
  }
  return CARD_PASTEL_ACCENTS[Math.abs(hash) % CARD_PASTEL_ACCENTS.length]
}

export type OpenTripOptions = {
  accentClass?: string
  transitionOrigin?: CardExpansionOrigin
}

type Props = {
  active: boolean
  activeUserId: string | null
  onOpenTrip: (itinerary: Itinerary, options?: OpenTripOptions) => void
}

type ExitingGridCard = {
  item: TripSummaryItem
  accentBar: string
  left: number
  top: number
  width: number
  height: number
  durationMs: number
  easing: string
  reduced: boolean
}

type PendingGridReflow = {
  prevCards: Map<
    string,
    {
      rect: GridRectSnapshot
      item: TripSummaryItem
      accentBar: string
    }
  >
  hostLeft: number
  hostTop: number
}

export default function History({ active, activeUserId, onOpenTrip }: Props) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(active)
  const [items, setItems] = useState<TripSummaryItem[]>([])
  const [openingTripId, setOpeningTripId] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState('')
  const [deletingTripId, setDeletingTripId] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [onlyMyTrips, setOnlyMyTrips] = useState(Boolean(activeUserId))
  const [exitingCards, setExitingCards] = useState<ExitingGridCard[]>([])
  const gridHostRef = useRef<HTMLDivElement | null>(null)
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const accentRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const titleRefs = useRef<Map<string, HTMLSpanElement>>(new Map())
  const exitingRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const gridAnimationsRef = useRef<Set<Animation>>(new Set())
  const exitingTimerRef = useRef<number | null>(null)
  const pendingGridReflowRef = useRef<PendingGridReflow | null>(null)
  const mountedRef = useRef(true)
  const listRequestIdRef = useRef(0)
  const openRequestIdRef = useRef(0)

  const cancelGridAnimations = useCallback(() => {
    for (const anim of gridAnimationsRef.current) {
      anim.cancel()
    }
    gridAnimationsRef.current.clear()
  }, [])

  const clearExitingState = useCallback(() => {
    if (exitingTimerRef.current !== null) {
      window.clearTimeout(exitingTimerRef.current)
      exitingTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      listRequestIdRef.current += 1
      openRequestIdRef.current += 1
      cancelGridAnimations()
      clearExitingState()
    }
  }, [cancelGridAnimations, clearExitingState])

  useEffect(() => {
    setOnlyMyTrips(Boolean(activeUserId))
  }, [activeUserId])

  async function loadTrips() {
    const requestId = ++listRequestIdRef.current
    setLoading(true)
    try {
      const response = await listTrips(
        onlyMyTrips && activeUserId ? activeUserId : null,
      )
      if (!mountedRef.current || listRequestIdRef.current !== requestId) {
        return
      }
      setItems(response.items)
    } catch (error) {
      if (!mountedRef.current || listRequestIdRef.current !== requestId) {
        return
      }
      console.error(error)
      toast.error(t('history.loadError'))
    } finally {
      if (mountedRef.current && listRequestIdRef.current === requestId) {
        setLoading(false)
      }
    }
  }

  async function openTrip(tripId: string, accentClass: string) {
    const requestId = ++openRequestIdRef.current
    setOpeningTripId(tripId)
    try {
      const response = await getTripDetail(tripId)
      if (!mountedRef.current || openRequestIdRef.current !== requestId) {
        return
      }
      onOpenTrip(response.itinerary, {
        accentClass,
        transitionOrigin: {
          cardElement: cardRefs.current.get(tripId) ?? null,
          accentElement: accentRefs.current.get(tripId) ?? null,
          titleElement: titleRefs.current.get(tripId) ?? null,
        },
      })
      toast.success(t('history.openSuccess'))
    } catch (error) {
      if (!mountedRef.current || openRequestIdRef.current !== requestId) {
        return
      }
      console.error(error)
      toast.error(t('history.openError'))
    } finally {
      if (mountedRef.current && openRequestIdRef.current === requestId) {
        setOpeningTripId('')
      }
    }
  }

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) {
      return items
    }
    return items.filter(
      (item) =>
        item.destination.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.trip_id.toLowerCase().includes(q),
    )
  }, [items, searchQuery])

  function captureGridSnapshot() {
    const hostRect = gridHostRef.current?.isConnected
      ? gridHostRef.current.getBoundingClientRect()
      : null
    const prevCards = new Map<
      string,
      { rect: GridRectSnapshot; item: TripSummaryItem; accentBar: string }
    >()
    filteredItems.forEach((item) => {
      const el = cardRefs.current.get(item.trip_id)
      if (!el?.isConnected) {
        return
      }
      const r = el.getBoundingClientRect()
      prevCards.set(item.trip_id, {
        rect: {
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height,
        },
        item,
        accentBar: getTripAccentClass(item.trip_id),
      })
    })
    pendingGridReflowRef.current = {
      prevCards,
      hostLeft: hostRect?.left ?? 0,
      hostTop: hostRect?.top ?? 0,
    }
  }

  async function removeTrip(tripId: string) {
    setDeletingTripId(tripId)
    try {
      await deleteTrip(tripId)
      if (!mountedRef.current) {
        return
      }
      captureGridSnapshot()
      setItems((prev) => prev.filter((item) => item.trip_id !== tripId))
      setConfirmDeleteId('')
      toast.success(t('history.deleteSuccess'))
    } catch (error) {
      console.error(error)
      toast.error(t('history.deleteError'))
    } finally {
      if (mountedRef.current) {
        setDeletingTripId('')
      }
    }
  }

  useEffect(() => {
    if (active) {
      void loadTrips()
    }
  }, [active, activeUserId, onlyMyTrips])

  useLayoutEffect(() => {
    const pending = pendingGridReflowRef.current
    if (!pending) {
      return
    }
    pendingGridReflowRef.current = null

    const { durationMs, exitDurationMs, staggerMs, easing, reduced } =
      getGridReflowTiming()
    const { prevCards, hostLeft, hostTop } = pending

    cancelGridAnimations()
    clearExitingState()

    function trackGridAnimation(anim: Animation, cardEl?: HTMLElement) {
      gridAnimationsRef.current.add(anim)
      const cleanup = () => {
        gridAnimationsRef.current.delete(anim)
        if (cardEl) {
          cardEl.style.zIndex = ''
        }
      }
      anim.onfinish = cleanup
      anim.oncancel = cleanup
    }

    const nextIds = new Set(filteredItems.map((item) => item.trip_id))
    const nextExiting: ExitingGridCard[] = []
    for (const [tripId, prevEntry] of prevCards.entries()) {
      if (!nextIds.has(tripId)) {
        nextExiting.push({
          item: prevEntry.item,
          accentBar: prevEntry.accentBar,
          left: prevEntry.rect.left - hostLeft,
          top: prevEntry.rect.top - hostTop,
          width: prevEntry.rect.width,
          height: prevEntry.rect.height,
          durationMs: exitDurationMs,
          easing: reduced ? 'ease-out' : easing,
          reduced,
        })
      }
    }
    setExitingCards(nextExiting)
    if (nextExiting.length > 0) {
      exitingTimerRef.current = window.setTimeout(() => {
        exitingTimerRef.current = null
        if (mountedRef.current) {
          setExitingCards([])
        }
      }, exitDurationMs + 32)
    }

    let staggerIdx = 0
    for (const item of filteredItems) {
      const cardEl = cardRefs.current.get(item.trip_id)
      if (!cardEl || typeof cardEl.animate !== 'function') {
        continue
      }

      const prevEntry = prevCards.get(item.trip_id)
      const delay = reduced ? 0 : Math.min(staggerIdx, 8) * staggerMs

      if (!prevEntry) {
        staggerIdx += 1
        if (reduced) {
          trackGridAnimation(
            cardEl.animate([{ opacity: 0.72 }, { opacity: 1 }], {
              duration: durationMs,
              easing,
            }),
          )
        } else {
          cardEl.style.zIndex = '10'
          trackGridAnimation(
            cardEl.animate(
              [
                {
                  opacity: 0,
                  transform: 'translate3d(0, 10px, 0) scale(0.98)',
                },
                { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
              ],
              { duration: durationMs, delay, easing, fill: 'backwards' },
            ),
            cardEl,
          )
        }
        continue
      }

      if (reduced) {
        continue
      }

      const r = cardEl.getBoundingClientRect()
      const keyframes = buildGridReflowKeyframes(prevEntry.rect, {
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height,
      })
      if (!keyframes) {
        continue
      }

      staggerIdx += 1
      cardEl.style.zIndex = '10'
      trackGridAnimation(
        cardEl.animate(keyframes, {
          duration: durationMs,
          delay,
          easing,
          fill: 'backwards',
        }),
        cardEl,
      )
    }
  }, [cancelGridAnimations, clearExitingState, filteredItems])

  useLayoutEffect(() => {
    if (exitingCards.length === 0) {
      return
    }
    for (const entry of exitingCards) {
      const el = exitingRefs.current.get(entry.item.trip_id)
      if (!el || typeof el.animate !== 'function') {
        continue
      }
      const anim = el.animate(
        entry.reduced
          ? [{ opacity: 1 }, { opacity: 0 }]
          : [
              { opacity: 1, transform: 'scale(1)' },
              { opacity: 0, transform: 'scale(0.96)' },
            ],
        {
          duration: entry.durationMs,
          easing: entry.easing,
          fill: 'forwards',
        },
      )
      gridAnimationsRef.current.add(anim)
      const cleanup = () => {
        gridAnimationsRef.current.delete(anim)
      }
      anim.onfinish = cleanup
      anim.oncancel = cleanup
    }
  }, [exitingCards])

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap justify-between items-end gap-4 pb-6 border-b border-[var(--miro-hairline-soft)]">
        <div className="space-y-1.5">
          <span className="inline-block rounded-full bg-[var(--miro-teal-light)] px-3 py-1 text-xs font-semibold text-[var(--miro-moss-dark)]">
            {t('history.badge')}
          </span>
          <h1 className="text-3xl sm:text-[36px] font-medium tracking-[-0.5px] leading-[1.2] text-[var(--miro-ink-deep)]">
            {t('history.title')}
          </h1>
          <p className="text-sm text-[var(--miro-slate)]">
            {t('history.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Input
            className="w-60 h-10 bg-[var(--miro-surface)] border-[var(--miro-hairline)]"
            value={searchQuery}
            placeholder={t('history.searchPlaceholder')}
            onChange={(e) => {
              captureGridSnapshot()
              setSearchQuery(e.target.value)
            }}
          />
          {activeUserId && (
            <Button
              type="button"
              size="sm"
              variant={onlyMyTrips ? 'default' : 'outline'}
              onClick={() => {
                setOnlyMyTrips((prev) => !prev)
              }}
            >
              {onlyMyTrips
                ? t('history.mine', { userId: activeUserId })
                : t('history.allUsers')}
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={loadTrips}>
            {t('common.refresh')}
          </Button>
        </div>
      </div>

      {loading ? (
        <div
          aria-busy="true"
          aria-label="Loading saved itineraries"
          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
        >
          {[0, 1, 2].map((idx) => (
            <Card
              key={idx}
              className="flex flex-col justify-between overflow-hidden border-[var(--miro-hairline)] rounded-2xl min-h-[236px]"
            >
              <div>
                <div className={`h-2 w-full ${CARD_PASTEL_ACCENTS[idx]}`} />
                <div className="p-6 pb-2 space-y-2.5">
                  <div className="h-6 w-2/3 rounded-lg bg-[var(--miro-surface)]" />
                  <div className="h-3.5 w-1/2 rounded-md bg-[var(--miro-surface)]" />
                </div>
              </div>
              <div className="p-6 pt-3 space-y-4">
                <div className="space-y-2">
                  <div className="h-3.5 w-full rounded bg-[var(--miro-surface)]" />
                  <div className="h-3.5 w-5/6 rounded bg-[var(--miro-surface)]" />
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <div className="h-9 flex-1 rounded-full bg-[var(--miro-surface)]" />
                  <div className="h-9 w-20 rounded-full bg-[var(--miro-surface)]" />
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <div ref={gridHostRef} className="relative">
          {exitingCards.length > 0 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
            >
              {exitingCards.map((entry) => (
                <div
                  key={`exit-${entry.item.trip_id}`}
                  ref={(el) => {
                    if (el) {
                      exitingRefs.current.set(entry.item.trip_id, el)
                    } else {
                      exitingRefs.current.delete(entry.item.trip_id)
                    }
                  }}
                  data-exiting-trip-id={entry.item.trip_id}
                  style={{
                    position: 'absolute',
                    left: entry.left,
                    top: entry.top,
                    width: entry.width,
                    height: entry.height,
                  }}
                >
                  <Card className="h-full flex flex-col justify-between overflow-hidden border-[var(--miro-hairline)] rounded-2xl">
                    <div>
                      <div className={`h-2 w-full ${entry.accentBar}`} />
                      <CardHeader className="pb-2 pt-5">
                        <CardTitle className="flex items-start justify-between gap-2 text-xl font-medium">
                          <span className="inline-block w-fit text-[var(--miro-ink-deep)]">
                            {entry.item.destination}
                          </span>
                        </CardTitle>
                        <p className="text-xs text-[var(--miro-stone)]">
                          {t('history.updatedPrefix')}{' '}
                          {formatTimestamp(
                            entry.item.updated_at || entry.item.created_at,
                          )}
                        </p>
                      </CardHeader>
                    </div>
                    <CardContent className="space-y-4">
                      <p className="text-sm text-[var(--miro-slate)] line-clamp-3 leading-relaxed">
                        {entry.item.summary}
                      </p>
                    </CardContent>
                  </Card>
                </div>
              ))}
            </div>
          )}

          {filteredItems.length === 0 ? (
            <div className="relative z-10 text-center py-14 rounded-[28px] border border-dashed border-[var(--miro-hairline-strong)] bg-[var(--miro-surface-soft)] text-sm text-[var(--miro-slate)]">
              {items.length === 0
                ? t('history.emptyDescription')
                : t('history.emptyTitle')}
            </div>
          ) : (
            <div className="relative grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredItems.map((item) => {
                const isConfirming = confirmDeleteId === item.trip_id
                const isOpening = openingTripId === item.trip_id
                const isDeleting = deletingTripId === item.trip_id
                const accentBar = getTripAccentClass(item.trip_id)

                return (
                  <Card
                    key={item.trip_id}
                    ref={(el) => {
                      if (el) {
                        cardRefs.current.set(item.trip_id, el)
                      } else {
                        cardRefs.current.delete(item.trip_id)
                      }
                    }}
                    data-trip-card-id={item.trip_id}
                    className="relative flex flex-col justify-between overflow-hidden border-[var(--miro-hairline)] rounded-2xl"
                  >
                    <div>
                      <div
                        ref={(el) => {
                          if (el) {
                            accentRefs.current.set(item.trip_id, el)
                          } else {
                            accentRefs.current.delete(item.trip_id)
                          }
                        }}
                        className={`h-2 w-full ${accentBar}`}
                      />
                      <CardHeader className="pb-2 pt-5">
                        <CardTitle className="flex items-start justify-between gap-2 text-xl font-medium">
                          <span
                            ref={(el) => {
                              if (el) {
                                titleRefs.current.set(item.trip_id, el)
                              } else {
                                titleRefs.current.delete(item.trip_id)
                              }
                            }}
                            className="inline-block w-fit text-[var(--miro-ink-deep)]"
                          >
                            {item.destination}
                          </span>
                          {item.user_id && (
                            <span className="shrink-0 rounded-full bg-[var(--miro-surface)] border border-[var(--miro-hairline)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--miro-slate)]">
                              👤 {item.user_id}
                            </span>
                          )}
                        </CardTitle>
                        <p className="text-xs text-[var(--miro-stone)]">
                          {t('history.updatedPrefix')}{' '}
                          {formatTimestamp(item.updated_at || item.created_at)}
                        </p>
                      </CardHeader>
                    </div>

                    <CardContent className="space-y-4">
                      <p className="text-sm text-[var(--miro-slate)] line-clamp-3 leading-relaxed">
                        {item.summary}
                      </p>
                      <div className="flex items-center gap-2 pt-1">
                        <Button
                          size="sm"
                          className="flex-1"
                          disabled={isOpening || isDeleting}
                          onClick={() => void openTrip(item.trip_id, accentBar)}
                        >
                          {isOpening
                            ? t('common.loading')
                            : t('history.openBoard')}
                        </Button>
                        {isConfirming ? (
                          <>
                            <Button
                              variant="destructive"
                              size="sm"
                              disabled={isDeleting}
                              onClick={() => void removeTrip(item.trip_id)}
                            >
                              {isDeleting
                                ? t('common.loading')
                                : t('common.confirm')}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={isDeleting}
                              onClick={() => setConfirmDeleteId('')}
                            >
                              {t('common.cancel')}
                            </Button>
                          </>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            className="text-[var(--miro-coral-dark)] border-[var(--miro-red-border)] hover:bg-[var(--miro-red-bg)]"
                            disabled={isOpening}
                            onClick={() => setConfirmDeleteId(item.trip_id)}
                          >
                            {t('history.deleteTrip')}
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
