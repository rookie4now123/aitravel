import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  SegmentedPillGroup,
  useSegmentedPillItem,
} from '@/components/ui/SegmentedPillGroup'
import type { TravelLeg } from '../types'
import {
  buildCurvedArcPoints,
  buildLocalPathPoints,
  buildTripPlaybackSteps,
} from '../utils/mapGeometry'
import type { LatLngTuple } from '../utils/mapGeometry'
import { prefersReducedMotion } from '../utils/motion'
import TripPlaybackController from './map/TripPlaybackController'

const EMPTY_LEGS: TravelLeg[] = []

const CARTO_KEY_SUFFIX = import.meta.env.VITE_CARTO_API_KEY
  ? `?key=${encodeURIComponent(import.meta.env.VITE_CARTO_API_KEY)}`
  : ''
const CARTO_LIGHT_URL = `https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png${CARTO_KEY_SUFFIX}`
const CARTO_DARK_URL = `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png${CARTO_KEY_SUFFIX}`
const LEAFLET_CSS_SRI = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY='
const LEAFLET_JS_SRI = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo='
const CARTO_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'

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

export interface TripMapPoint {
  key: string
  dayIndex: number
  city?: string | null
  date: string
  theme: string
  name: string
  address: string
  latitude: number | null | undefined
  longitude: number | null | undefined
  poiId?: string | null
  imageUrl?: string | null
  description: string
  kind?: 'spot' | 'hotel' | 'meal'
}

/**
 * Deduplicate repeated hotel pins across multi-day stays and gently spiral apart
 * pins that share identical coordinates so none stay hidden underneath another.
 */
function prepareDisplayPins(
  points: TripMapPoint[],
): Array<TripMapPoint & { displayLat: number; displayLng: number }> {
  const seenHotels = new Set<string>()
  const coordCounts = new Map<string, number>()
  const result: Array<
    TripMapPoint & { displayLat: number; displayLng: number }
  > = []

  for (const point of points) {
    const lat = point.latitude as number
    const lng = point.longitude as number
    if (point.kind === 'hotel') {
      const hotelKey = `${point.name.trim().toLowerCase()}-${lat.toFixed(4)}-${lng.toFixed(4)}`
      if (seenHotels.has(hotelKey)) {
        continue
      }
      seenHotels.add(hotelKey)
    }
    const coordKey = `${lat.toFixed(4)},${lng.toFixed(4)}`
    const overlapCount = coordCounts.get(coordKey) ?? 0
    coordCounts.set(coordKey, overlapCount + 1)

    if (overlapCount === 0) {
      result.push({ ...point, displayLat: lat, displayLng: lng })
    } else {
      const angle = overlapCount * 1.4
      const radius = 0.00045 * Math.ceil(overlapCount / 2)
      result.push({
        ...point,
        displayLat: lat + Math.sin(angle) * radius,
        displayLng: lng + Math.cos(angle) * radius,
      })
    }
  }
  return result
}

declare global {
  interface Window {
    L?: any
  }
}

type Props = {
  points: TripMapPoint[]
  intercityLegs?: TravelLeg[]
  origin?: string | null
  dayCities?: Record<number, string>
  selectedDay?: number | 'all'
  onSelectDay?: (day: number | 'all') => void
  height?: string
}

let leafletLoadPromise: Promise<void> | null = null

function ensureLeafletAssets(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Map renders in browser only.'))
  }
  if (window.L) {
    return Promise.resolve()
  }
  if (leafletLoadPromise) {
    return leafletLoadPromise
  }

  leafletLoadPromise = new Promise((resolve, reject) => {
    if (!document.querySelector('link[data-leaflet-css="true"]')) {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'
      link.integrity = LEAFLET_CSS_SRI
      link.crossOrigin = 'anonymous'
      link.dataset.leafletCss = 'true'
      document.head.appendChild(link)
    }

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[data-leaflet-js="true"]',
    )
    if (existingScript) {
      existingScript.addEventListener('load', () => resolve(), { once: true })
      existingScript.addEventListener(
        'error',
        () => {
          existingScript.remove()
          leafletLoadPromise = null
          reject(new Error('Failed to load Leaflet map library.'))
        },
        { once: true },
      )
      return
    }

    const script = document.createElement('script')
    script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
    script.integrity = LEAFLET_JS_SRI
    script.crossOrigin = 'anonymous'
    script.async = true
    script.dataset.leafletJs = 'true'
    script.onload = () => resolve()
    script.onerror = () => {
      script.remove()
      leafletLoadPromise = null
      reject(new Error('Failed to load Leaflet map library.'))
    }
    document.head.appendChild(script)
  })

  return leafletLoadPromise
}

function buildPopupElement(
  titleText: string,
  metaText: string,
  subText: string,
  lat: number,
  lng: number,
): HTMLElement {
  const wrap = document.createElement('div')
  wrap.style.maxWidth = '230px'
  wrap.style.fontFamily =
    "'Roobert PRO', 'Plus Jakarta Sans', -apple-system, sans-serif"
  wrap.style.fontSize = '12px'
  wrap.style.lineHeight = '1.4'
  wrap.style.color = 'var(--miro-ink)'

  const title = document.createElement('div')
  title.style.fontWeight = '600'
  title.style.marginBottom = '2px'
  title.style.color = 'var(--miro-ink-deep)'
  title.textContent = titleText
  wrap.appendChild(title)

  if (metaText) {
    const meta = document.createElement('div')
    meta.style.color = 'var(--miro-slate)'
    meta.style.marginBottom = '2px'
    meta.textContent = metaText
    wrap.appendChild(meta)
  }

  if (subText) {
    const sub = document.createElement('div')
    sub.style.color = 'var(--miro-steel)'
    sub.style.marginBottom = '4px'
    sub.textContent = subText
    wrap.appendChild(sub)
  }

  const link = document.createElement('a')
  link.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${titleText} ${lat},${lng}`,
  )}`
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.style.color = 'var(--miro-blue)'
  link.style.fontWeight = '600'
  link.textContent = 'Open in Google Maps ↗'
  wrap.appendChild(link)

  return wrap
}

function detectDarkMode(): boolean {
  if (typeof document === 'undefined') {
    return false
  }
  return document.documentElement.classList.contains('dark')
}

export default function TripRouteMap({
  points,
  intercityLegs = EMPTY_LEGS,
  origin,
  dayCities,
  selectedDay: controlledDay,
  onSelectDay,
  height = '380px',
}: Props) {
  const mapContainer = useRef<HTMLDivElement | null>(null)
  const mapInstance = useRef<any>(null)
  const tileLayerRef = useRef<any>(null)
  const appliedTileThemeRef = useRef<boolean | null>(null)
  const overlayLayer = useRef<any>(null)
  const hasFittedInitialView = useRef(false)
  const [internalDay, setInternalDay] = useState<number | 'all'>('all')
  const [recenterTick, setRecenterTick] = useState(0)
  const [stopPlaybackSignal, setStopPlaybackSignal] = useState(0)
  const [isReplaying, setIsReplaying] = useState(false)
  const [fallbackNotice, setFallbackNotice] = useState('')
  const [loadError, setLoadError] = useState('')
  const [ready, setReady] = useState(false)
  const [isDark, setIsDark] = useState<boolean>(detectDarkMode)

  const activeDay = controlledDay ?? internalDay
  const setDay = (val: number | 'all') => {
    setInternalDay(val)
    onSelectDay?.(val)
  }

  const handleManualSelectDay = (val: number | 'all') => {
    if (isReplaying) {
      setStopPlaybackSignal((s) => s + 1)
    }
    setDay(val)
  }

  // Live theme observer so Light/Dark mode swaps CartoDB Voyager <-> Dark Matter instantly
  useEffect(() => {
    if (
      typeof document === 'undefined' ||
      typeof MutationObserver === 'undefined'
    ) {
      return
    }
    const root = document.documentElement
    const observer = new MutationObserver(() => {
      setIsDark(root.classList.contains('dark'))
    })
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  const validPoints = useMemo(
    () =>
      points.filter(
        (point) =>
          typeof point.latitude === 'number' &&
          typeof point.longitude === 'number' &&
          !Number.isNaN(point.latitude) &&
          !Number.isNaN(point.longitude),
      ),
    [points],
  )

  const validLegs = useMemo(
    () =>
      intercityLegs.filter(
        (leg) =>
          typeof leg.from_latitude === 'number' &&
          typeof leg.from_longitude === 'number' &&
          typeof leg.to_latitude === 'number' &&
          typeof leg.to_longitude === 'number',
      ),
    [intercityLegs],
  )

  const playbackSteps = useMemo(
    () => buildTripPlaybackSteps(validPoints, validLegs),
    [validPoints, validLegs],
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
        if (leg.departure_day != null) {
          legDaySet.add(leg.departure_day)
        }
      }
      for (const [dayKey, cityName] of Object.entries(dayCities)) {
        const dayIdx = Number(dayKey)
        if (!Number.isFinite(dayIdx) || map.has(dayIdx)) {
          continue
        }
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

  const hasMapData = validPoints.length > 0 || validLegs.length > 0

  const destroyMapInstance = useCallback(() => {
    if (mapInstance.current) {
      mapInstance.current.remove()
      mapInstance.current = null
      tileLayerRef.current = null
      appliedTileThemeRef.current = null
      overlayLayer.current = null
      hasFittedInitialView.current = false
    }
  }, [])

  useEffect(() => {
    if (!hasMapData) {
      destroyMapInstance()
      setReady(false)
      return
    }
    let cancelled = false
    const isCancelled = () => cancelled
    const getContainer = () => mapContainer.current

    async function initLeaflet() {
      if (!getContainer()) {
        return
      }
      try {
        setLoadError('')
        await ensureLeafletAssets()
        const container = getContainer()
        if (isCancelled() || !window.L || !container) {
          return
        }
        if (!mapInstance.current) {
          const firstPoint = validPoints.at(0)
          const firstLeg = validLegs.at(0)
          const initialLatLng: [number, number] = firstPoint
            ? [firstPoint.latitude as number, firstPoint.longitude as number]
            : firstLeg &&
                firstLeg.from_latitude != null &&
                firstLeg.from_longitude != null
              ? [firstLeg.from_latitude, firstLeg.from_longitude]
              : [48.8566, 2.3522]
          const reduced = prefersReducedMotion()
          const map = window.L.map(container, {
            center: initialLatLng,
            zoom: 4,
            zoomControl: true,
            scrollWheelZoom: false,
            zoomAnimation: !reduced,
            markerZoomAnimation: !reduced,
          })
          const initialDark = detectDarkMode()
          tileLayerRef.current = window.L.tileLayer(
            initialDark ? CARTO_DARK_URL : CARTO_LIGHT_URL,
            {
              attribution: CARTO_ATTRIBUTION,
              subdomains: 'abcd',
              maxZoom: 20,
            },
          ).addTo(map)
          appliedTileThemeRef.current = initialDark
          overlayLayer.current = window.L.layerGroup().addTo(map)
          mapInstance.current = map
          hasFittedInitialView.current = false
        }
        if (!isCancelled()) {
          setReady(true)
        }
      } catch (err) {
        if (!isCancelled()) {
          setLoadError(
            err instanceof Error
              ? err.message
              : 'Interactive map tiles are currently unavailable.',
          )
        }
      }
    }

    void initLeaflet()

    return () => {
      cancelled = true
      destroyMapInstance()
      setReady(false)
    }
  }, [destroyMapInstance, hasMapData])

  // Swap CartoDB Voyager <-> Dark Matter when theme changes
  useEffect(() => {
    if (!ready || !window.L || !mapInstance.current || !tileLayerRef.current) {
      return
    }
    if (appliedTileThemeRef.current === isDark) {
      return
    }
    const nextUrl = isDark ? CARTO_DARK_URL : CARTO_LIGHT_URL
    if (typeof tileLayerRef.current.setUrl === 'function') {
      tileLayerRef.current.setUrl(nextUrl)
    } else {
      mapInstance.current.removeLayer(tileLayerRef.current)
      tileLayerRef.current = window.L.tileLayer(nextUrl, {
        attribution: CARTO_ATTRIBUTION,
        subdomains: 'abcd',
        maxZoom: 20,
      }).addTo(mapInstance.current)
    }
    appliedTileThemeRef.current = isDark
  }, [isDark, ready])

  useEffect(() => {
    if (!ready || !mapContainer.current || !mapInstance.current) {
      return
    }
    const map = mapInstance.current
    const timer = window.setTimeout(() => {
      map.invalidateSize()
    }, 60)

    if (typeof ResizeObserver === 'undefined') {
      return () => {
        window.clearTimeout(timer)
      }
    }

    const observer = new ResizeObserver(() => {
      map.invalidateSize()
    })
    observer.observe(mapContainer.current)
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
    }
  }, [ready])

  useEffect(() => {
    if (!ready || !window.L || !mapInstance.current || !overlayLayer.current) {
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
        const dashArray =
          mode === 'flight' ? '7, 6' : mode === 'vessel' ? '6, 7' : undefined
        const arcClassName =
          mode === 'flight' || mode === 'vessel'
            ? 'miro-map-flow-arc'
            : undefined

        const pairKey = [
          leg.from_city.trim().toLowerCase(),
          leg.to_city.trim().toLowerCase(),
        ]
          .sort()
          .join('|')
        const pairIdx = seenPairs.get(pairKey) ?? 0
        seenPairs.set(pairKey, pairIdx + 1)

        // Draw curved Bézier arc for flights & vessels (separating return legs cleanly)
        const arcPoints =
          mode === 'flight' || mode === 'vessel'
            ? buildCurvedArcPoints(
                fromCoord,
                toCoord,
                pairIdx === 0 ? 1 : -0.75,
              )
            : [fromCoord, toCoord]

        const polyline = L.polyline(arcPoints, {
          color: strokeColor,
          weight: mode === 'flight' ? 2.8 : 3.2,
          opacity: 0.9,
          dashArray,
          className: arcClassName,
        })
        polyline.bindTooltip(
          `${leg.from_city} → ${leg.to_city} (${mode.toUpperCase()}${
            leg.estimated_duration_hours
              ? ` · ~${leg.estimated_duration_hours}h`
              : ''
          })`,
        )
        polyline.addTo(group)

        // Subtle midpoint transport badge along curved flight/vessel arcs
        if (mode === 'flight' || mode === 'vessel') {
          const midPt = arcPoints[Math.floor(arcPoints.length / 2)]
          const badgeHtml =
            mode === 'flight'
              ? `<div style="background:${isDark ? '#1c1c21' : '#ffffff'};border:1.5px solid ${strokeColor};border-radius:999px;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:12px;box-shadow:0 2px 8px rgba(0,0,0,0.2);">✈️</div>`
              : `<div style="background:${isDark ? '#1c1c21' : '#ffffff'};border:1.5px solid ${strokeColor};border-radius:999px;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:12px;box-shadow:0 2px 8px rgba(0,0,0,0.2);">⛴️</div>`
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
        validLegs[0].from_latitude != null &&
        validLegs[0].from_longitude != null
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

      const icon = L.divIcon({
        className: 'custom-trip-pin',
        html: iconHtml,
        iconSize: [28, 24],
        iconAnchor: [14, 12],
      })

      const marker = L.marker(coord, { icon })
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

    if (activeDay !== 'all' || validLegs.length === 0) {
      spotsByDay.forEach((spotCoords, dayIdx) => {
        const hotelCoord = hotelByDay.get(dayIdx)
        const chain = hotelCoord ? [hotelCoord, ...spotCoords] : spotCoords
        for (let i = 0; i < chain.length - 1; i += 1) {
          const hopPoints = buildLocalPathPoints(chain[i], chain[i + 1])
          L.polyline(hopPoints, {
            color: '#0fbcb0',
            weight: 3,
            opacity: 0.9,
            dashArray: '5, 8',
            className: 'miro-map-local-flow',
          }).addTo(group)
        }
      })
    }

    let cityZoomTarget = false
    if (activeDay !== 'all' && boundsCoords.length === 0) {
      let foundFallbackCity = false
      const targetCity = dayCities?.[activeDay]?.trim().toLowerCase()
      if (targetCity) {
        const matchedTo = validLegs.find(
          (leg) => leg.to_city.trim().toLowerCase() === targetCity,
        )
        const matchedFrom = validLegs.find(
          (leg) => leg.from_city.trim().toLowerCase() === targetCity,
        )
        const cityCoord: [number, number] | null = matchedTo
          ? [matchedTo.to_latitude as number, matchedTo.to_longitude as number]
          : matchedFrom
            ? [
                matchedFrom.from_latitude as number,
                matchedFrom.from_longitude as number,
              ]
            : null
        if (cityCoord) {
          boundsCoords.push(cityCoord)
          cityZoomTarget = true
          foundFallbackCity = true
          const cityName = dayCities?.[activeDay] || targetCity
          const cityMarker = L.circleMarker(cityCoord, {
            radius: 8,
            fillColor: '#4262ff',
            color: '#ffffff',
            weight: 2,
            fillOpacity: 0.95,
          })
          cityMarker.bindPopup(
            buildPopupElement(
              cityName,
              `Day ${activeDay} City Overview`,
              'No spot-level coordinates for this day',
              cityCoord[0],
              cityCoord[1],
            ),
          )
          cityMarker.addTo(group)
          setFallbackNotice(
            `Showing ${cityName} area for Day ${activeDay} (no spot-level pins).`,
          )
        }
      }

      if (
        !foundFallbackCity &&
        (validPoints.length > 0 || validLegs.length > 0)
      ) {
        for (const p of validPoints) {
          boundsCoords.push([p.latitude as number, p.longitude as number])
        }
        for (const l of validLegs) {
          boundsCoords.push(
            [l.from_latitude as number, l.from_longitude as number],
            [l.to_latitude as number, l.to_longitude as number],
          )
        }
        setFallbackNotice(
          `Day ${activeDay} has no coordinates; showing full trip route.`,
        )
      }
    }

    if (!isReplaying) {
      try {
        const reduced = prefersReducedMotion()
        const animate =
          !reduced &&
          hasFittedInitialView.current &&
          Boolean(mapInstance.current._loaded)
        const singleZoom = cityZoomTarget ? 11 : 13
        if (boundsCoords.length === 1) {
          if (animate) {
            mapInstance.current.flyTo(boundsCoords[0], singleZoom, {
              duration: 0.6,
            })
          } else {
            mapInstance.current.setView(boundsCoords[0], singleZoom, {
              animate: !reduced,
            })
          }
        } else if (boundsCoords.length > 1) {
          const bounds = L.latLngBounds(boundsCoords)
          if (bounds.getNorthEast().equals(bounds.getSouthWest())) {
            if (animate) {
              mapInstance.current.flyTo(bounds.getCenter(), singleZoom, {
                duration: 0.6,
              })
            } else {
              mapInstance.current.setView(bounds.getCenter(), singleZoom, {
                animate: !reduced,
              })
            }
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
      } catch {
        // Keep existing viewport if bounds fit fails
      }
    }
  }, [
    activeDay,
    dayCities,
    isDark,
    isReplaying,
    origin,
    ready,
    recenterTick,
    validLegs,
    validPoints,
  ])

  if (validPoints.length === 0 && validLegs.length === 0) {
    return (
      <div className="rounded-xl border border-[var(--miro-hairline)] bg-[var(--miro-surface)] p-6 text-center text-sm text-[var(--miro-slate)]">
        No coordinates available for map pins yet.
      </div>
    )
  }

  const fillHeight = height === '100%'

  return (
    <div
      className={
        fillHeight ? 'flex h-full min-h-0 flex-col gap-3' : 'space-y-3'
      }
    >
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
            label={`Full Route${validLegs.length > 0 ? ` (${validLegs.length} legs)` : ''}`}
            onClick={() => handleManualSelectDay('all')}
          />
          {dayTabs.map(([dayIdx, label]) => (
            <MapDayPill
              key={dayIdx}
              value={String(dayIdx)}
              label={label}
              onClick={() => handleManualSelectDay(dayIdx)}
            />
          ))}
        </SegmentedPillGroup>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            if (isReplaying) {
              setStopPlaybackSignal((s) => s + 1)
            }
            setRecenterTick((t) => t + 1)
          }}
        >
          Recenter
        </Button>
      </div>

      {ready && mapInstance.current && playbackSteps.length > 0 && (
        <TripPlaybackController
          map={mapInstance.current}
          steps={playbackSteps}
          isDark={isDark}
          externalStopSignal={stopPlaybackSignal}
          onActiveDayChange={setDay}
          onPlayingChange={setIsReplaying}
        />
      )}

      {loadError ? (
        <div className="rounded-xl border border-[var(--miro-yellow-deep)]/40 bg-[var(--miro-surface-yellow)] p-4 text-xs text-[var(--miro-yellow-dark)]">
          Map tile script could not load ({loadError}). Route coordinates
          summary:{' '}
          {validLegs.length > 0
            ? validLegs.map((l) => `${l.from_city} → ${l.to_city}`).join(' | ')
            : validPoints.map((p) => `D${p.dayIndex} ${p.name}`).join(' · ')}
        </div>
      ) : (
        <div
          ref={mapContainer}
          className={`w-full rounded-xl border border-[var(--miro-hairline)] overflow-hidden bg-[var(--miro-surface)] ${
            fillHeight ? 'min-h-[340px] flex-1' : ''
          }`}
          style={fillHeight ? { zIndex: 1 } : { height, zIndex: 1 }}
        />
      )}

      {fallbackNotice && !loadError && (
        <div className="rounded-xl border border-[var(--miro-blue)]/30 bg-[var(--miro-surface-featured)] px-3 py-1.5 text-xs text-[var(--miro-blue)]">
          {fallbackNotice}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--miro-slate)]">
        <div className="flex flex-wrap items-center gap-3">
          <span>🔵 Day Spot</span>
          <span>🏨 Hotel</span>
          <span>🟠 🍽 Restaurant</span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-4 border-t-2 border-dashed border-[#0fbcb0]" />
            Local Day Route
          </span>
          {validLegs.length > 0 && (
            <>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block w-4 border-t-2 border-dashed border-[var(--miro-blue)]" />
                Flight Arc
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block w-4 border-t-2 border-[var(--miro-ink)]" />
                Train
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block w-4 border-t-2 border-[#fcb900]" />
                Car
              </span>
            </>
          )}
        </div>
        <span>
          {isDark ? 'CartoDB Dark Matter' : 'CartoDB Voyager'} · $0 API key
        </span>
      </div>
    </div>
  )
}
