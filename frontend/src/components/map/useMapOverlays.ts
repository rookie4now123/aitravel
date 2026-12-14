import { useEffect, useRef, useState } from 'react'
import type { TravelLeg } from '../../types'
import {
  buildCurvedArcPoints,
  buildLocalPathPoints,
} from '../../utils/mapGeometry'
import type {
  DayWaypoint,
  LatLngTuple,
  RoutedPathOverride,
} from '../../utils/mapGeometry'
import { prefersReducedMotion } from '../../utils/motion'
import { formatDistance, formatDuration } from '../../utils/streetRouting'
import type { LandTravelMode, RoutedLeg } from '../../utils/streetRouting'
import { buildPopupElement, prepareDisplayPins } from './mapUtils'
import type { TripMapPoint } from './mapUtils'

type Options = {
  mapInstance: React.MutableRefObject<any>
  overlayLayer: React.MutableRefObject<any>
  hasFittedInitialView: React.MutableRefObject<boolean>
  ready: boolean
  activeDay: number | 'all'
  validPoints: TripMapPoint[]
  validLegs: TravelLeg[]
  activeDayChain: DayWaypoint[]
  dayRoutedLegs: RoutedLeg[]
  carIntercityRoutes: Map<string, RoutedPathOverride>
  effectiveLandMode: LandTravelMode
  highlightedLegIdx: number | null
  setHighlightedLegIdx: React.Dispatch<React.SetStateAction<number | null>>
  setExpandedGuideLegIdx: React.Dispatch<React.SetStateAction<number | null>>
  isDark: boolean
  isReplaying: boolean
  recenterTick: number
  dataSignature: string
  origin?: string | null
  dayCities?: Record<number, string>
}

export function useMapOverlays({
  mapInstance,
  overlayLayer,
  hasFittedInitialView,
  ready,
  activeDay,
  validPoints,
  validLegs,
  activeDayChain,
  dayRoutedLegs,
  carIntercityRoutes,
  effectiveLandMode,
  highlightedLegIdx,
  setHighlightedLegIdx,
  setExpandedGuideLegIdx,
  isDark,
  isReplaying,
  recenterTick,
  dataSignature,
  origin,
  dayCities,
}: Options) {
  const [fallbackNotice, setFallbackNotice] = useState('')
  const lastFittedViewKeyRef = useRef('')

  useEffect(() => {
    if (!ready) {
      lastFittedViewKeyRef.current = ''
      return
    }
    if (!window.L || !mapInstance.current || !overlayLayer.current) {
      return
    }

    const L = window.L
    const group = overlayLayer.current
    group.clearLayers()
    setFallbackNotice('')

    const boundsCoords: Array<[number, number]> = []
    const filteredPoints =
      activeDay === 'all'
        ? validPoints
        : validPoints.filter((p) => p.dayIndex === activeDay)

    const legsToDraw =
      activeDay === 'all'
        ? validLegs
        : validLegs.filter((leg) => leg.departure_day === activeDay)

    if (
      legsToDraw.length > 0 &&
      activeDay !== 'all' &&
      filteredPoints.length === 0
    ) {
      setFallbackNotice(
        `Showing inter-city travel leg for Day ${activeDay} (no spot-level pins).`,
      )
    }

    // 1. Draw Intercity Legs
    if (legsToDraw.length > 0) {
      const seenPairs = new Map<string, number>()

      legsToDraw.forEach((leg) => {
        const fromCoord: [number, number] = [
          leg.from_latitude as number,
          leg.from_longitude as number,
        ]
        const toCoord: [number, number] = [
          leg.to_latitude as number,
          leg.to_longitude as number,
        ]
        boundsCoords.push(fromCoord, toCoord)

        const mode = (leg.mode || 'flight').toLowerCase()
        const strokeColor =
          mode === 'flight'
            ? isDark
              ? '#7c92ff'
              : '#4262ff'
            : mode === 'vessel'
              ? '#0fbcb0'
              : mode === 'train'
                ? isDark
                  ? '#f2f3f7'
                  : '#1c1c1e'
                : '#fcb900'

        const pairKey = [
          leg.from_city.trim().toLowerCase(),
          leg.to_city.trim().toLowerCase(),
        ]
          .sort()
          .join('|')
        const pairIdx = seenPairs.get(pairKey) ?? 0
        seenPairs.set(pairKey, pairIdx + 1)

        const legIdx = validLegs.indexOf(leg)
        const legRouteKey = `leg-${legIdx}-${leg.from_city}-${leg.to_city}`
        const carRoute =
          mode === 'car' ? carIntercityRoutes.get(legRouteKey) : null
        const arcPoints =
          mode === 'flight' || mode === 'vessel'
            ? buildCurvedArcPoints(
                fromCoord,
                toCoord,
                pairIdx === 0 ? 1 : -0.75,
              )
            : (carRoute?.path ?? [fromCoord, toCoord])

        const polyline = L.polyline(arcPoints, {
          color: strokeColor,
          weight: mode === 'flight' ? 2.8 : 3.2,
          opacity: 0.9,
          dashArray:
            mode === 'flight' ? '7, 6' : mode === 'vessel' ? '6, 7' : undefined,
          className:
            mode === 'flight' || mode === 'vessel'
              ? 'miro-map-flow-arc'
              : undefined,
        })
        polyline.bindTooltip(
          `${leg.from_city} → ${leg.to_city} (${mode.toUpperCase()}${
            leg.estimated_duration_hours
              ? ` · ~${leg.estimated_duration_hours}h`
              : ''
          })`,
        )
        polyline.addTo(group)

        if (mode === 'flight' || mode === 'vessel') {
          const midPt = arcPoints[Math.floor(arcPoints.length / 2)]
          const iconEmoji = mode === 'flight' ? '✈️' : '⛴️'
          const badgeHtml = `<div style="background:${isDark ? '#1c1c21' : '#ffffff'};border:1.5px solid ${strokeColor};border-radius:999px;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:12px;box-shadow:0 2px 8px rgba(0,0,0,0.2);">${iconEmoji}</div>`
          L.marker(midPt, {
            interactive: false,
            icon: L.divIcon({
              className: 'custom-arc-badge',
              html: badgeHtml,
              iconSize: [24, 24],
              iconAnchor: [12, 12],
            }),
          }).addTo(group)
        }

        const cityMarker = L.circleMarker(toCoord, {
          radius: 7,
          fillColor: strokeColor,
          color: '#ffffff',
          weight: 2,
          fillOpacity: 0.95,
        })
        cityMarker.bindPopup(
          buildPopupElement(
            leg.to_city,
            `Arrival via ${mode.toUpperCase()} (Day ${leg.departure_day ?? '-'})`,
            leg.notes || '',
            toCoord[0],
            toCoord[1],
          ),
        )
        cityMarker.addTo(group)
      })

      if (
        activeDay === 'all' &&
        origin &&
        validLegs[0]?.from_latitude != null &&
        validLegs[0]?.from_longitude != null
      ) {
        const originCoord: [number, number] = [
          validLegs[0].from_latitude,
          validLegs[0].from_longitude,
        ]
        const originPin = L.circleMarker(originCoord, {
          radius: 8,
          fillColor: '#ffd02f',
          color: '#1c1c1e',
          weight: 2,
          fillOpacity: 1,
        })
        originPin.bindPopup(
          buildPopupElement(
            origin,
            'Trip Origin',
            'Door-to-door start & return',
            originCoord[0],
            originCoord[1],
          ),
        )
        originPin.addTo(group)
      }
    }

    // 2. Draw Day Markers (Hotels, Spots, Meals)
    const hotelByDay = new Map<number, LatLngTuple>()
    for (const pt of filteredPoints) {
      if (pt.kind === 'hotel' && !hotelByDay.has(pt.dayIndex)) {
        hotelByDay.set(pt.dayIndex, [
          pt.latitude as number,
          pt.longitude as number,
        ])
      }
    }

    const spotsByDay = new Map<number, LatLngTuple[]>()
    const displayPins = prepareDisplayPins(filteredPoints)
    let daySpotSeq = 0

    displayPins.forEach((point) => {
      const coord: LatLngTuple = [point.displayLat, point.displayLng]
      boundsCoords.push(coord)

      const kind = point.kind ?? 'spot'
      if (kind === 'spot') {
        daySpotSeq += 1
        const arr = spotsByDay.get(point.dayIndex) ?? []
        arr.push(coord)
        spotsByDay.set(point.dayIndex, arr)
      }

      if (activeDay !== 'all' && !isReplaying && kind === 'spot') {
        L.marker(coord, {
          interactive: false,
          icon: L.divIcon({
            className: 'custom-focus-radar',
            html: `<div style="position:relative;width:36px;height:36px;display:flex;align-items:center;justify-content:center;"><span class="miro-pin-radar" style="border-color:${isDark ? '#7c92ff' : '#4262ff'};"></span></div>`,
            iconSize: [36, 36],
            iconAnchor: [18, 18],
          }),
        }).addTo(group)
      }

      const iconHtml =
        kind === 'hotel'
          ? `<div style="background:#1c1c1e;color:#ffffff;border:2px solid #ffffff;border-radius:999px;padding:2px 7px;font-size:11px;font-weight:700;box-shadow:0 2px 6px rgba(5,0,56,0.28);white-space:nowrap;">🏨</div>`
          : kind === 'meal'
            ? `<div style="background:#ea580c;color:#ffffff;border:2px solid #ffffff;border-radius:999px;padding:2px 7px;font-size:11px;font-weight:700;box-shadow:0 2px 6px rgba(5,0,56,0.28);white-space:nowrap;">🍽</div>`
            : `<div style="background:#4262ff;color:#ffffff;border:2px solid #ffffff;border-radius:999px;padding:2px 7px;font-size:11px;font-weight:700;box-shadow:0 2px 6px rgba(5,0,56,0.28);white-space:nowrap;">${activeDay === 'all' ? `D${point.dayIndex}` : daySpotSeq}</div>`

      const marker = L.marker(coord, {
        icon: L.divIcon({
          className: 'custom-trip-pin',
          html: iconHtml,
          iconSize: [28, 24],
          iconAnchor: [14, 12],
        }),
      })
      marker.bindPopup(
        buildPopupElement(
          point.name,
          `Day ${point.dayIndex}${point.city ? ` (${point.city})` : ''} · ${point.theme}`,
          point.address,
          coord[0],
          coord[1],
        ),
      )
      marker.addTo(group)
    })

    // 3. Draw Local Day Routes (Road casing, Street polylines, Distance badges)
    if (activeDay !== 'all' && activeDayChain.length >= 2) {
      const routeColor =
        effectiveLandMode === 'car'
          ? isDark
            ? '#7c92ff'
            : '#4262ff'
          : '#0fbcb0'

      for (let i = 0; i < activeDayChain.length - 1; i += 1) {
        const routed = dayRoutedLegs.at(i)
        const segPoints =
          routed?.path ??
          buildLocalPathPoints(
            activeDayChain[i].coord,
            activeDayChain[i + 1].coord,
          )
        const isHighlighted = highlightedLegIdx === i

        if (routed) {
          L.polyline(segPoints, {
            color: isDark ? '#0f1117' : '#ffffff',
            weight: isHighlighted ? 8 : 6,
            opacity: 0.9,
          }).addTo(group)
        }

        const line = L.polyline(segPoints, {
          color: isHighlighted ? '#fcb900' : routeColor,
          weight: isHighlighted ? 5 : routed ? 3.8 : 3,
          opacity: highlightedLegIdx != null && !isHighlighted ? 0.35 : 0.95,
          dashArray: routed ? undefined : '5, 8',
          className: routed ? undefined : 'miro-map-local-flow',
        })
        line.addTo(group)

        if (typeof line.on === 'function') {
          line.on('click', () => {
            setHighlightedLegIdx((prev) => (prev === i ? null : i))
            setExpandedGuideLegIdx(i)
          })
        }

        if (routed) {
          const midPt = segPoints[Math.floor(segPoints.length / 2)]
          const pillHtml = `
            <div style="background:${isDark ? '#1c1c21' : '#ffffff'};color:${isDark ? '#f2f3f7' : '#1c1c1e'};border:1.5px solid ${isHighlighted ? '#fcb900' : routeColor};border-radius:999px;padding:2px 8px;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.2);">
              ${effectiveLandMode === 'car' ? '🚗' : '🚶'} ${formatDuration(routed.durationSeconds)} · ${formatDistance(routed.distanceMeters)}
            </div>
          `
          const badge = L.marker(midPt, {
            icon: L.divIcon({
              className: 'custom-leg-metric',
              html: pillHtml,
              iconSize: [0, 0],
              iconAnchor: [44, 12],
            }),
          })
          if (typeof badge.on === 'function') {
            badge.on('click', () => {
              setHighlightedLegIdx((prev) => (prev === i ? null : i))
              setExpandedGuideLegIdx(i)
            })
          }
          badge.addTo(group)
        }
      }
    } else if (validLegs.length === 0) {
      spotsByDay.forEach((spotCoords, dayIdx) => {
        const hotelCoord = hotelByDay.get(dayIdx)
        const chain = hotelCoord ? [hotelCoord, ...spotCoords] : spotCoords
        for (let i = 0; i < chain.length - 1; i += 1) {
          L.polyline(buildLocalPathPoints(chain[i], chain[i + 1]), {
            color: '#0fbcb0',
            weight: 3,
            opacity: 0.9,
            dashArray: '5, 8',
            className: 'miro-map-local-flow',
          }).addTo(group)
        }
      })
    }

    // 4. Fallback city view if day has no coordinates
    let cityZoomTarget = false
    if (activeDay !== 'all' && boundsCoords.length === 0) {
      const targetCity = dayCities?.[activeDay]?.trim().toLowerCase()
      if (targetCity) {
        const matched = validLegs.find(
          (leg) =>
            leg.to_city.trim().toLowerCase() === targetCity ||
            leg.from_city.trim().toLowerCase() === targetCity,
        )
        const cityCoord: [number, number] | null = matched
          ? matched.to_city.trim().toLowerCase() === targetCity
            ? [matched.to_latitude as number, matched.to_longitude as number]
            : [
                matched.from_latitude as number,
                matched.from_longitude as number,
              ]
          : null

        if (cityCoord) {
          boundsCoords.push(cityCoord)
          cityZoomTarget = true
          const cityName = dayCities?.[activeDay] || targetCity
          L.circleMarker(cityCoord, {
            radius: 8,
            fillColor: '#4262ff',
            color: '#ffffff',
            weight: 2,
            fillOpacity: 0.95,
          })
            .bindPopup(
              buildPopupElement(
                cityName,
                `Day ${activeDay} City Overview`,
                'No spot-level coordinates for this day',
                cityCoord[0],
                cityCoord[1],
              ),
            )
            .addTo(group)
          setFallbackNotice(
            `Showing ${cityName} area for Day ${activeDay} (no spot-level pins).`,
          )
        }
      }
      if (!cityZoomTarget && (validPoints.length > 0 || validLegs.length > 0)) {
        validPoints.forEach((p) =>
          boundsCoords.push([p.latitude as number, p.longitude as number]),
        )
        validLegs.forEach((l) =>
          boundsCoords.push(
            [l.from_latitude as number, l.from_longitude as number],
            [l.to_latitude as number, l.to_longitude as number],
          ),
        )
        setFallbackNotice(
          `Day ${activeDay} has no coordinates; showing full trip route.`,
        )
      }
    }

    // 5. Fit Map Camera
    const viewKey = `${activeDay}|${recenterTick}|${dataSignature}`
    if (!isReplaying && lastFittedViewKeyRef.current !== viewKey) {
      try {
        const reduced = prefersReducedMotion()
        const animate =
          !reduced &&
          hasFittedInitialView.current &&
          Boolean(mapInstance.current._loaded)
        const singleZoom = cityZoomTarget ? 11 : 13
        if (boundsCoords.length === 1) {
          if (animate)
            mapInstance.current.flyTo(boundsCoords[0], singleZoom, {
              duration: 0.6,
            })
          else
            mapInstance.current.setView(boundsCoords[0], singleZoom, {
              animate: !reduced,
            })
        } else if (boundsCoords.length > 1) {
          const bounds = L.latLngBounds(boundsCoords)
          if (bounds.getNorthEast().equals(bounds.getSouthWest())) {
            if (animate)
              mapInstance.current.flyTo(bounds.getCenter(), singleZoom, {
                duration: 0.6,
              })
            else
              mapInstance.current.setView(bounds.getCenter(), singleZoom, {
                animate: !reduced,
              })
          } else if (animate) {
            mapInstance.current.flyToBounds(bounds, {
              padding: [44, 44],
              duration: 0.6,
            })
          } else {
            mapInstance.current.fitBounds(bounds, {
              padding: [44, 44],
              animate: !reduced,
            })
          }
        }
        hasFittedInitialView.current = true
        lastFittedViewKeyRef.current = viewKey
      } catch {
        // Keep current view if fitBounds calculation fails
      }
    }
  }, [
    activeDay,
    activeDayChain,
    carIntercityRoutes,
    dataSignature,
    dayCities,
    dayRoutedLegs,
    effectiveLandMode,
    highlightedLegIdx,
    isDark,
    isReplaying,
    origin,
    ready,
    recenterTick,
    validLegs,
    validPoints,
    hasFittedInitialView,
    mapInstance,
    overlayLayer,
    setExpandedGuideLegIdx,
    setHighlightedLegIdx,
  ])

  return { fallbackNotice }
}
