import { useCallback, useRef, useState } from 'react'
import type { TravelLeg } from '../types'
import type { OsrmEndpointBases } from '../utils/streetRouting'
import DayRouteGuide from './map/DayRouteGuide'
import MapHeaderControls from './map/MapHeaderControls'
import MapLegend from './map/MapLegend'
import TripPlaybackController from './map/TripPlaybackController'
import type { TripMapPoint } from './map/mapUtils'
import { useLeafletMap } from './map/useLeafletMap'
import { useMapOverlays } from './map/useMapOverlays'
import { useMapRouting } from './map/useMapRouting'

export type { TripMapPoint } from './map/mapUtils'

const EMPTY_LEGS: TravelLeg[] = []

type Props = {
  points: TripMapPoint[]
  intercityLegs?: TravelLeg[]
  origin?: string | null
  dayCities?: Record<number, string>
  selectedDay?: number | 'all'
  onSelectDay?: (day: number | 'all') => void
  height?: string
  routingBaseUrls?: OsrmEndpointBases
}

export default function TripRouteMap({
  points,
  intercityLegs = EMPTY_LEGS,
  origin,
  dayCities,
  selectedDay: controlledDay,
  onSelectDay,
  height = '380px',
  routingBaseUrls,
}: Props) {
  const [internalDay, setInternalDay] = useState<number | 'all'>('all')
  const [recenterTick, setRecenterTick] = useState(0)
  const [stopPlaybackSignal, setStopPlaybackSignal] = useState(0)
  const [isReplaying, setIsReplaying] = useState(false)
  const [replayScopeDay, setReplayScopeDay] = useState<number | 'all' | null>(
    null,
  )

  const activeDay = controlledDay ?? internalDay
  const activeDayRef = useRef(activeDay)
  activeDayRef.current = activeDay

  const setDay = (val: number | 'all') => {
    setInternalDay(val)
    onSelectDay?.(val)
  }

  const handleManualSelectDay = (val: number | 'all') => {
    if (isReplaying) setStopPlaybackSignal((s) => s + 1)
    setDay(val)
  }

  const handlePlayingChange = useCallback((playing: boolean) => {
    setIsReplaying(playing)
    setReplayScopeDay((prev) =>
      playing ? (prev ?? activeDayRef.current) : null,
    )
  }, [])

  // 1. OSRM data and route calculation
  const routing = useMapRouting({
    points,
    intercityLegs,
    activeDay,
    replayScopeDay,
    dayCities,
    routingBaseUrls,
  })

  // 2. Map container and Leaflet instance lifecycle
  const firstPt = routing.validPoints.at(0)
  const firstLeg = routing.validLegs.at(0)
  const initialCenter: [number, number] | undefined = firstPt
    ? [firstPt.latitude as number, firstPt.longitude as number]
    : firstLeg?.from_latitude != null && firstLeg.from_longitude != null
      ? [firstLeg.from_latitude, firstLeg.from_longitude]
      : undefined

  const {
    mapContainer,
    mapInstance,
    overlayLayer,
    hasFittedInitialView,
    ready,
    loadError,
    isDark,
  } = useLeafletMap({
    hasMapData: routing.validPoints.length > 0 || routing.validLegs.length > 0,
    initialCenter,
  })

  // 3. Layer drawing and camera bounds
  const { fallbackNotice } = useMapOverlays({
    mapInstance,
    overlayLayer,
    hasFittedInitialView,
    ready,
    activeDay,
    validPoints: routing.validPoints,
    validLegs: routing.validLegs,
    activeDayChain: routing.activeDayChain,
    dayRoutedLegs: routing.dayRoutedLegs,
    carIntercityRoutes: routing.carIntercityRoutes,
    effectiveLandMode: routing.effectiveLandMode,
    highlightedLegIdx: routing.highlightedLegIdx,
    setHighlightedLegIdx: routing.setHighlightedLegIdx,
    setExpandedGuideLegIdx: routing.setExpandedGuideLegIdx,
    isDark,
    isReplaying,
    recenterTick,
    dataSignature: routing.dataSignature,
    origin,
    dayCities,
  })

  if (routing.validPoints.length === 0 && routing.validLegs.length === 0) {
    return (
      <div className="rounded-xl border border-[var(--miro-hairline)] bg-[var(--miro-surface)] p-6 text-center text-sm text-[var(--miro-slate)]">
        No coordinates available for map pins yet.
      </div>
    )
  }

  const fillHeight = height === '100%'
  const hasDayHops = activeDay !== 'all' && routing.activeDayChain.length >= 2

  return (
    <div
      className={
        fillHeight ? 'flex h-full min-h-0 flex-col gap-3' : 'space-y-3'
      }
    >
      <MapHeaderControls
        activeDay={activeDay}
        validLegsCount={routing.validLegs.length}
        dayTabs={routing.dayTabs}
        effectiveLandMode={routing.effectiveLandMode}
        hasDayHops={hasDayHops}
        showRouteGuide={routing.showRouteGuide}
        onSelectDay={handleManualSelectDay}
        onSetLandMode={routing.setLandModeOverride}
        onToggleRouteGuide={() => routing.setShowRouteGuide((v) => !v)}
        onRecenter={() => {
          if (isReplaying) setStopPlaybackSignal((s) => s + 1)
          setRecenterTick((t) => t + 1)
        }}
      />

      {ready && mapInstance.current && routing.playbackSteps.length > 0 && (
        <TripPlaybackController
          map={mapInstance.current}
          steps={routing.playbackSteps}
          scopeDay={routing.playbackScopeDay}
          isDark={isDark}
          externalStopSignal={stopPlaybackSignal}
          onActiveDayChange={setDay}
          onPlayingChange={handlePlayingChange}
        />
      )}

      {loadError ? (
        <div className="rounded-xl border border-[var(--miro-yellow-deep)]/40 bg-[var(--miro-surface-yellow)] p-4 text-xs text-[var(--miro-yellow-dark)]">
          Map tile script could not load ({loadError}). Route coordinates
          summary:{' '}
          {routing.validLegs.length > 0
            ? routing.validLegs
                .map((l) => `${l.from_city} → ${l.to_city}`)
                .join(' | ')
            : routing.validPoints
                .map((p) => `D${p.dayIndex} ${p.name}`)
                .join(' · ')}
        </div>
      ) : (
        <div
          className={
            fillHeight
              ? 'grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[1fr_320px]'
              : 'grid grid-cols-1 gap-3 lg:grid-cols-[1fr_320px]'
          }
          style={
            !(hasDayHops && routing.showRouteGuide)
              ? { gridTemplateColumns: '1fr' }
              : undefined
          }
        >
          <div
            ref={mapContainer}
            className={`w-full rounded-xl border border-[var(--miro-hairline)] overflow-hidden bg-[var(--miro-surface)] ${
              fillHeight ? 'min-h-[340px] h-full' : ''
            }`}
            style={fillHeight ? { zIndex: 1 } : { height, zIndex: 1 }}
          />

          {hasDayHops && routing.showRouteGuide && (
            <DayRouteGuide
              activeDay={activeDay}
              waypoints={routing.activeDayChain}
              dayRoutedLegs={routing.dayRoutedLegs}
              effectiveLandMode={routing.effectiveLandMode}
              routingLoading={routing.routingLoading}
              highlightedLegIdx={routing.highlightedLegIdx}
              expandedGuideLegIdx={routing.expandedGuideLegIdx}
              fillHeight={fillHeight}
              onSelectLeg={(idx, routed) => {
                routing.setHighlightedLegIdx((prev) =>
                  prev === idx ? null : idx,
                )
                if (routed && mapInstance.current && window.L) {
                  mapInstance.current.flyToBounds(
                    window.L.latLngBounds(routed.path),
                    {
                      padding: [60, 60],
                      maxZoom: 16,
                      duration: 0.5,
                    },
                  )
                }
              }}
              onToggleExpand={(idx) =>
                routing.setExpandedGuideLegIdx((prev) =>
                  prev === idx ? null : idx,
                )
              }
            />
          )}
        </div>
      )}

      {fallbackNotice && !loadError && (
        <div className="rounded-xl border border-[var(--miro-blue)]/30 bg-[var(--miro-surface-featured)] px-3 py-1.5 text-xs text-[var(--miro-blue)]">
          {fallbackNotice}
        </div>
      )}

      <MapLegend hasValidLegs={routing.validLegs.length > 0} isDark={isDark} />
    </div>
  )
}
