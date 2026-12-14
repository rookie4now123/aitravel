import { useEffect, useMemo, useState } from 'react'
import type { TravelLeg } from '../../types'
import {
  buildDayWaypointChain,
  buildTripPlaybackSteps,
  filterOutlierDayPoints,
} from '../../utils/mapGeometry'
import type { DayWaypoint, RoutedPathOverride } from '../../utils/mapGeometry'
import {
  fetchStreetRouteLegs,
  suggestLandMode,
} from '../../utils/streetRouting'
import type {
  LandTravelMode,
  OsrmEndpointBases,
  RoutedLeg,
} from '../../utils/streetRouting'
import type { TripMapPoint } from './mapUtils'

type Options = {
  points: TripMapPoint[]
  intercityLegs: TravelLeg[]
  activeDay: number | 'all'
  replayScopeDay: number | 'all' | null
  dayCities?: Record<number, string>
  routingBaseUrls?: OsrmEndpointBases
}

export function useMapRouting({
  points,
  intercityLegs,
  activeDay,
  replayScopeDay,
  dayCities,
  routingBaseUrls,
}: Options) {
  const [landModeOverride, setLandModeOverride] =
    useState<LandTravelMode | null>(null)
  const [dayRoutedLegs, setDayRoutedLegs] = useState<RoutedLeg[]>([])
  const [carIntercityRoutes, setCarIntercityRoutes] = useState<
    Map<string, RoutedPathOverride>
  >(() => new Map())
  const [routingLoading, setRoutingLoading] = useState(false)
  const [highlightedLegIdx, setHighlightedLegIdx] = useState<number | null>(
    null,
  )
  const [expandedGuideLegIdx, setExpandedGuideLegIdx] = useState<number | null>(
    null,
  )
  const [showRouteGuide, setShowRouteGuide] = useState(true)

  const validLegs = useMemo(
    () =>
      intercityLegs.filter(
        (l) =>
          typeof l.from_latitude === 'number' &&
          typeof l.from_longitude === 'number' &&
          typeof l.to_latitude === 'number' &&
          typeof l.to_longitude === 'number',
      ),
    [intercityLegs],
  )

  const validPoints = useMemo(
    () => filterOutlierDayPoints(points, validLegs),
    [points, validLegs],
  )

  const activeDayChain = useMemo<DayWaypoint[]>(() => {
    if (activeDay === 'all') return []
    return buildDayWaypointChain(
      validPoints.filter((p) => p.dayIndex === activeDay),
    )
  }, [activeDay, validPoints])

  const effectiveLandMode = useMemo<LandTravelMode>(() => {
    if (landModeOverride) return landModeOverride
    return suggestLandMode(activeDayChain.map((w) => w.coord))
  }, [activeDayChain, landModeOverride])

  useEffect(() => {
    setLandModeOverride(null)
    setHighlightedLegIdx(null)
    setExpandedGuideLegIdx(null)
  }, [activeDay])

  // Fetch real OSRM street routes for current active day
  useEffect(() => {
    if (activeDay === 'all' || activeDayChain.length < 2) {
      setDayRoutedLegs([])
      setRoutingLoading(false)
      return
    }
    const controller = new AbortController()
    setRoutingLoading(true)
    void fetchStreetRouteLegs(
      activeDayChain.map((w) => w.coord),
      effectiveLandMode,
      controller.signal,
      routingBaseUrls,
    ).then((legs) => {
      if (!controller.signal.aborted) {
        setDayRoutedLegs(legs ?? [])
        setRoutingLoading(false)
      }
    })
    return () => controller.abort()
  }, [activeDay, activeDayChain, effectiveLandMode, routingBaseUrls])

  // Fetch real highway routes for intercity 'car' legs
  useEffect(() => {
    const carLegs = validLegs
      .map((leg, idx) => ({ leg, idx }))
      .filter(({ leg }) => (leg.mode || '').toLowerCase() === 'car')
    if (carLegs.length === 0) {
      setCarIntercityRoutes(new Map())
      return
    }
    const controller = new AbortController()
    void Promise.all(
      carLegs.map(async ({ leg, idx }) => {
        const res = await fetchStreetRouteLegs(
          [
            [leg.from_latitude as number, leg.from_longitude as number],
            [leg.to_latitude as number, leg.to_longitude as number],
          ],
          'car',
          controller.signal,
          routingBaseUrls,
        )
        return {
          key: `leg-${idx}-${leg.from_city}-${leg.to_city}`,
          routed: res?.[0] ?? null,
        }
      }),
    ).then((entries) => {
      if (controller.signal.aborted) return
      const next = new Map<string, RoutedPathOverride>()
      for (const { key, routed } of entries) {
        if (routed) {
          next.set(key, {
            path: routed.path,
            mode: 'car',
            distanceMeters: routed.distanceMeters,
            durationSeconds: routed.durationSeconds,
          })
        }
      }
      setCarIntercityRoutes(next)
    })
    return () => controller.abort()
  }, [routingBaseUrls, validLegs])

  const routedPathsForPlayback = useMemo(() => {
    const map = new Map<string, RoutedPathOverride>(carIntercityRoutes)
    if (activeDay !== 'all') {
      dayRoutedLegs.forEach((leg, idx) => {
        map.set(`day-${activeDay}-hop-${idx}`, {
          path: leg.path,
          mode: leg.mode,
          distanceMeters: leg.distanceMeters,
          durationSeconds: leg.durationSeconds,
        })
      })
    }
    return map
  }, [activeDay, carIntercityRoutes, dayRoutedLegs])

  const playbackScopeDay = replayScopeDay ?? activeDay
  const playbackSteps = useMemo(
    () =>
      buildTripPlaybackSteps(validPoints, validLegs, {
        scopeDay: playbackScopeDay,
        routedPaths: routedPathsForPlayback,
      }),
    [playbackScopeDay, routedPathsForPlayback, validLegs, validPoints],
  )

  const dataSignature = useMemo(
    () =>
      `${validPoints.map((p) => `${p.key}:${p.latitude},${p.longitude}`).join('|')}::${validLegs
        .map(
          (l) =>
            `${l.from_city}-${l.to_city}:${l.departure_day ?? ''}:${l.from_latitude},${l.from_longitude}-${l.to_latitude},${l.to_longitude}`,
        )
        .join('|')}`,
    [validLegs, validPoints],
  )

  const dayTabs = useMemo(() => {
    const map = new Map<number, string>()
    for (const pt of validPoints) {
      if (!map.has(pt.dayIndex)) {
        map.set(
          pt.dayIndex,
          pt.city ? `Day ${pt.dayIndex} · ${pt.city}` : `Day ${pt.dayIndex}`,
        )
      }
    }
    if (dayCities && validLegs.length > 0) {
      const legCitySet = new Set<string>()
      const legDaySet = new Set<number>()
      for (const leg of validLegs) {
        legCitySet.add(leg.from_city.trim().toLowerCase())
        legCitySet.add(leg.to_city.trim().toLowerCase())
        if (leg.departure_day != null) legDaySet.add(leg.departure_day)
      }
      for (const [dayKey, cityName] of Object.entries(dayCities)) {
        const dayIdx = Number(dayKey)
        if (!Number.isFinite(dayIdx) || map.has(dayIdx)) continue
        const cleanCity = cityName.trim()
        if (
          (cleanCity && legCitySet.has(cleanCity.toLowerCase())) ||
          legDaySet.has(dayIdx)
        ) {
          map.set(
            dayIdx,
            cleanCity ? `Day ${dayIdx} · ${cleanCity}` : `Day ${dayIdx}`,
          )
        }
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0])
  }, [dayCities, validLegs, validPoints])

  return {
    validPoints,
    validLegs,
    activeDayChain,
    effectiveLandMode,
    setLandModeOverride,
    dayRoutedLegs,
    carIntercityRoutes,
    routingLoading,
    highlightedLegIdx,
    setHighlightedLegIdx,
    expandedGuideLegIdx,
    setExpandedGuideLegIdx,
    showRouteGuide,
    setShowRouteGuide,
    playbackScopeDay,
    playbackSteps,
    dataSignature,
    dayTabs,
  }
}
