    Plays only the currently selected day (and stays on that day when finished; shows Play Day 4 vs Play Trip).

    Real street-level routing & turn-by-turn guide on land via OSRM (routed-foot for walking / routed-car for driving), connecting Hotel → Spots & Meals in chronological order, with a 🚶 Walk / 🚗 Drive toggle, distance/time badges on the map, an expandable turn-by-turn street guide panel, and one-click Navigate ↗ Google Maps links — while keeping your curved flight/vessel arcs untouched.

    Distance-proportional samplePathAt so playback glides at a steady speed around real street corners instead of accelerating on straight boulevards.

    Blank-tile fallback to OpenStreetMap tiles whenever VITE_CARTO_API_KEY is not set.

1. New File: frontend/src/utils/streetRouting.ts

Batches an entire day's stops into a single OSRM request, caches it in memory, and gracefully returns null (falling back to your dashed curve) if offline or rate-limited.
import type { LatLngTuple } from './mapGeometry'

export type LandTravelMode = 'foot' | 'car'

export interface RouteInstructionStep {
  instruction: string
  distanceMeters: number
  durationSeconds: number
}

export interface RoutedLeg {
  fromIndex: number
  toIndex: number
  mode: LandTravelMode
  path: LatLngTuple[]
  distanceMeters: number
  durationSeconds: number
  steps: RouteInstructionStep[]
}

const routeCache = new Map<string, RoutedLeg[]>()

export function haversineKm(a: LatLngTuple, b: LatLngTuple): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(b[0] - a[0])
  const dLng = toRad(b[1] - a[1])
  const lat1 = toRad(a[0])
  const lat2 = toRad(b[0])
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

export function suggestLandMode(waypoints: LatLngTuple[]): LandTravelMode {
  if (waypoints.length < 2) return 'foot'
  let maxHopKm = 0
  for (let i = 0; i < waypoints.length - 1; i += 1) {
    maxHopKm = Math.max(maxHopKm, haversineKm(waypoints[i], waypoints[i + 1]))
  }
  return maxHopKm > 2.5 ? 'car' : 'foot'
}

function formatManeuver(step: any): string {
  const type: string = step.maneuver?.type ?? 'continue'
  const modifier: string = step.maneuver?.modifier ?? ''
  const road: string = step.name?.trim() || ''

  const modText = modifier ? ` ${modifier}` : ''
  const roadText = road ? ` onto ${road}` : ''

  switch (type) {
    case 'depart':
      return road ? `Head along ${road}` : 'Start along route'
    case 'arrive':
      return road ? `Arrive near ${road}` : 'Arrive at stop'
    case 'roundabout':
    case 'rotary': {
      const exit = step.maneuver?.exit ? ` (exit ${step.maneuver.exit})` : ''
      return `Take roundabout${exit}${roadText}`
    }
    case 'turn':
    case 'end of road':
    case 'fork':
      return `Turn${modText}${roadText}`
    case 'new name':
      return road ? `Continue onto ${road}` : 'Continue straight'
    case 'continue':
      return `Continue${modText}${roadText}`
    default:
      return `${type.charAt(0).toUpperCase()}${type.slice(1)}${modText}${roadText}`
  }
}

export async function fetchStreetRouteLegs(
  waypoints: LatLngTuple[],
  mode: LandTravelMode,
  signal?: AbortSignal,
): Promise<RoutedLeg[] | null> {
  if (waypoints.length < 2) {
    return null
  }

  const cacheKey = `${mode}:${waypoints
    .map(([lat, lng]) => `${lat.toFixed(4)},${lng.toFixed(4)}`)
    .join(';')}`
  const cached = routeCache.get(cacheKey)
  if (cached) {
    return cached
  }

  // OSRM expects lng,lat order
  const coords = waypoints.map(([lat, lng]) => `${lng},${lat}`).join(';')
  const baseUrl =
    mode === 'car'
      ? 'https://routing.openstreetmap.de/routed-car/route/v1/driving'
      : 'https://routing.openstreetmap.de/routed-foot/route/v1/foot'

  const url = `${baseUrl}/${coords}?overview=false&steps=true&geometries=geojson`

  try {
    const res = await fetch(url, { signal })
    if (!res.ok) {
      return null
    }
    const data = await res.json()
    const route = data?.routes?.[0]
    if (!route?.legs?.length) {
      return null
    }

    const legs: RoutedLeg[] = route.legs.map((leg: any, idx: number) => {
      const path: LatLngTuple[] = []
      const steps: RouteInstructionStep[] = []

      for (const s of leg.steps ?? []) {
        const geoCoords: Array<[number, number]> = s.geometry?.coordinates ?? []
        for (const [lng, lat] of geoCoords) {
          const prev = path[path.length - 1]
          if (!prev || prev[0] !== lat || prev[1] !== lng) {
            path.push([lat, lng])
          }
        }
        if ((s.distance ?? 0) > 0 || s.maneuver?.type === 'arrive') {
          steps.push({
            instruction: formatManeuver(s),
            distanceMeters: Math.round(s.distance ?? 0),
            durationSeconds: Math.round(s.duration ?? 0),
          })
        }
      }

      return {
        fromIndex: idx,
        toIndex: idx + 1,
        mode,
        path: path.length >= 2 ? path : [waypoints[idx], waypoints[idx + 1]],
        distanceMeters: Math.round(leg.distance ?? 0),
        durationSeconds: Math.round(leg.duration ?? 0),
        steps,
      }
    })

    routeCache.set(cacheKey, legs)
    return legs
  } catch {
    return null
  }
}

export function formatDistance(meters: number): string {
  return meters >= 1000
    ? `${(meters / 1000).toFixed(1)} km`
    : `${Math.max(10, Math.round(meters / 10) * 10)} m`
}

export function formatDuration(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60))
  if (mins < 60) {
    return `${mins} min`
  }
  const hours = Math.floor(mins / 60)
  const rem = mins % 60
  return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`
}

export function googleMapsDirectionsUrl(
  from: LatLngTuple,
  to: LatLngTuple,
  mode: LandTravelMode,
): string {
  const travelmode = mode === 'car' ? 'driving' : 'walking'
  return `https://www.google.com/maps/dir/?api=1&origin=${from[0]},${from[1]}&destination=${to[0]},${to[1]}&travelmode=${travelmode}`
}

2. Updated: frontend/src/utils/mapGeometry.ts

Key additions (fully backwards-compatible with existing tests/callers):

    buildDayWaypointChain(dayPoints): orders a day's stops chronologically (Hotel → Breakfast → Spots + Mid-day Lunch → Dinner) so restaurant pins are included in the route.

    samplePathAt: upgraded to arc-length (distance-proportional) sampling so real street polylines animate smoothly around turns.

    buildTripPlaybackSteps(points, intercityLegs, options?): supports scopeDay and routedPaths overrides.
    import type { TravelLeg } from '../types'

export type LatLngTuple = [number, number]

export type MinimalMapPoint = {
  key: string
  dayIndex: number
  city?: string | null
  date: string
  theme: string
  name: string
  latitude: number | null | undefined
  longitude: number | null | undefined
  kind?: 'spot' | 'hotel' | 'meal'
}

export type DayWaypoint = {
  key: string
  name: string
  kind: 'spot' | 'hotel' | 'meal'
  city: string
  theme: string
  coord: LatLngTuple
  spotNumber?: number
}

export type RoutedPathOverride = {
  path: LatLngTuple[]
  mode?: 'foot' | 'car'
  distanceMeters?: number
  durationSeconds?: number
}

export type BuildPlaybackOptions = {
  scopeDay?: number | 'all'
  routedPaths?: Map<string, RoutedPathOverride>
}

export type TripPlaybackStep =
  | {
      id: string
      kind: 'intercity'
      dayIndex: number
      mode: string
      fromCity: string
      toCity: string
      path: LatLngTuple[]
      label: string
      sublabel: string
    }
  | {
      id: string
      kind: 'local'
      dayIndex: number
      city: string
      fromName: string
      toName: string
      travelMode?: 'foot' | 'car'
      path: LatLngTuple[]
      label: string
      sublabel: string
    }
  | {
      id: string
      kind: 'spot_only'
      dayIndex: number
      city: string
      coord: LatLngTuple
      label: string
      sublabel: string
    }

/**
 * Order a single day's map points into a realistic daily itinerary chain:
 * Hotel -> Breakfast -> Spots (with Lunch interleaved mid-day) -> Dinner/other meals.
 */
export function buildDayWaypointChain(
  dayPoints: MinimalMapPoint[],
): DayWaypoint[] {
  const valid = dayPoints.filter(
    (p) =>
      typeof p.latitude === 'number' &&
      typeof p.longitude === 'number' &&
      !Number.isNaN(p.latitude) &&
      !Number.isNaN(p.longitude),
  )

  const hotel = valid.find((p) => p.kind === 'hotel')
  const spots = valid.filter((p) => (p.kind ?? 'spot') === 'spot')
  const meals = valid.filter((p) => p.kind === 'meal')

  const breakfasts: MinimalMapPoint[] = []
  const lunches: MinimalMapPoint[] = []
  const laterMeals: MinimalMapPoint[] = []

  for (const meal of meals) {
    const label = `${meal.theme} ${meal.name}`.toLowerCase()
    if (label.includes('breakfast') || label.includes('brunch')) {
      breakfasts.push(meal)
    } else if (label.includes('lunch') || label.includes('midday')) {
      lunches.push(meal)
    } else {
      laterMeals.push(meal)
    }
  }

  const ordered: DayWaypoint[] = []
  const pushPoint = (p: MinimalMapPoint, spotNumber?: number) => {
    ordered.push({
      key: p.key,
      name: p.name,
      kind: p.kind ?? 'spot',
      city: p.city || '',
      theme: p.theme,
      coord: [p.latitude as number, p.longitude as number],
      spotNumber,
    })
  }

  if (hotel) pushPoint(hotel)
  breakfasts.forEach((m) => pushPoint(m))

  const lunchInsertIdx = Math.ceil(spots.length / 2)
  spots.forEach((spot, idx) => {
    pushPoint(spot, idx + 1)
    if (idx + 1 === lunchInsertIdx) {
      lunches.forEach((m) => pushPoint(m))
    }
  })
  if (spots.length === 0) {
    lunches.forEach((m) => pushPoint(m))
  }

  laterMeals.forEach((m) => pushPoint(m))
  return ordered
}

export function buildCurvedArcPoints(
  from: LatLngTuple,
  to: LatLngTuple,
  archMultiplier = 1,
  segments = 28,
): LatLngTuple[] {
  const [lat1, lng1] = from
  const [lat2, lng2] = to
  const dLat = lat2 - lat1
  const dLng = lng2 - lng1
  const dist = Math.hypot(dLat, dLng)
  if (dist < 0.0005) {
    return [from, to]
  }

  const midLat = (lat1 + lat2) / 2
  const midLng = (lng1 + lng2) / 2

  let perpLat = -dLng / dist
  let perpLng = dLat / dist

  if (perpLat < 0) {
    perpLat = -perpLat
    perpLng = -perpLng
  }

  const archHeight = Math.min(dist * 0.2, 16) * archMultiplier
  const ctrlLat = Math.max(-82, Math.min(82, midLat + perpLat * archHeight))
  const ctrlLng = midLng + perpLng * archHeight

  const arc: LatLngTuple[] = []
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments
    const inv = 1 - t
    const lat = inv * inv * lat1 + 2 * inv * t * ctrlLat + t * t * lat2
    const lng = inv * inv * lng1 + 2 * inv * t * ctrlLng + t * t * lng2
    arc.push([lat, lng])
  }
  return arc
}

export function buildLocalPathPoints(
  from: LatLngTuple,
  to: LatLngTuple,
  segments = 18,
): LatLngTuple[] {
  return buildCurvedArcPoints(from, to, 0.35, segments)
}

export function computeHeadingDegrees(
  from: LatLngTuple,
  to: LatLngTuple,
): number {
  const [lat1, lng1] = from
  const [lat2, lng2] = to
  const midLatRad = (((lat1 + lat2) / 2) * Math.PI) / 180
  const dx = (lng2 - lng1) * Math.cos(midLatRad)
  const dy = lat2 - lat1
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) {
    return 0
  }
  return (Math.atan2(dx, dy) * 180) / Math.PI
}

/**
 * Sample a point, tangent heading, and progressive trail along `path` at t in [0, 1],
 * proportional to cumulative geometric distance so real street polylines animate at steady speed.
 */
export function samplePathAt(
  path: LatLngTuple[],
  t: number,
): {
  position: LatLngTuple
  headingDeg: number
  trail: LatLngTuple[]
} {
  if (path.length === 0) {
    return { position: [0, 0], headingDeg: 0, trail: [] }
  }
  if (path.length === 1) {
    return { position: path[0], headingDeg: 0, trail: [path[0]] }
  }

  const clamped = Math.max(0, Math.min(1, t))
  const cumDist: number[] = [0]
  let totalDist = 0

  for (let i = 0; i < path.length - 1; i += 1) {
    const [lat1, lng1] = path[i]
    const [lat2, lng2] = path[i + 1]
    const midLatRad = (((lat1 + lat2) / 2) * Math.PI) / 180
    const dx = (lng2 - lng1) * Math.cos(midLatRad)
    const dy = lat2 - lat1
    totalDist += Math.hypot(dx, dy)
    cumDist.push(totalDist)
  }

  if (totalDist < 1e-9) {
    return {
      position: path[path.length - 1],
      headingDeg: 0,
      trail: [path[0], path[path.length - 1]],
    }
  }

  const targetDist = clamped * totalDist
  let segIdx = path.length - 2
  for (let i = 0; i < cumDist.length - 1; i += 1) {
    if (targetDist <= cumDist[i + 1]) {
      segIdx = i
      break
    }
  }

  const segStart = cumDist[segIdx]
  const segLen = cumDist[segIdx + 1] - segStart
  const localT = segLen > 1e-12 ? (targetDist - segStart) / segLen : 0

  const a = path[segIdx]
  const b = path[segIdx + 1]
  const pos: LatLngTuple = [
    a[0] + (b[0] - a[0]) * localT,
    a[1] + (b[1] - a[1]) * localT,
  ]

  const headingDeg = computeHeadingDegrees(a, b)
  const trail = [...path.slice(0, segIdx + 1), pos]
  return { position: pos, headingDeg, trail }
}

export function buildTripPlaybackSteps(
  points: MinimalMapPoint[],
  intercityLegs: TravelLeg[],
  options?: BuildPlaybackOptions,
): TripPlaybackStep[] {
  const scopeDay = options?.scopeDay ?? 'all'
  const routedPaths = options?.routedPaths

  const validLegs = intercityLegs.filter(
    (leg) =>
      typeof leg.from_latitude === 'number' &&
      typeof leg.from_longitude === 'number' &&
      typeof leg.to_latitude === 'number' &&
      typeof leg.to_longitude === 'number',
  )

  const validPoints = points.filter(
    (p) =>
      typeof p.latitude === 'number' &&
      typeof p.longitude === 'number' &&
      !Number.isNaN(p.latitude) &&
      !Number.isNaN(p.longitude),
  )

  const allDaySet = new Set<number>()
  for (const p of validPoints) allDaySet.add(p.dayIndex)
  for (const l of validLegs) {
    if (l.departure_day != null) allDaySet.add(l.departure_day)
  }
  const allSortedDays = Array.from(allDaySet).sort((a, b) => a - b)
  const maxTripDay = allSortedDays[allSortedDays.length - 1]
  const targetDays =
    scopeDay === 'all'
      ? allSortedDays
      : allSortedDays.filter((d) => d === scopeDay)

  const seenPairs = new Map<string, number>()
  const steps: TripPlaybackStep[] = []
  const usedLegIndexes = new Set<number>()

  function pushLegStep(leg: TravelLeg, idx: number) {
    usedLegIndexes.add(idx)
    const from: LatLngTuple = [
      leg.from_latitude as number,
      leg.from_longitude as number,
    ]
    const to: LatLngTuple = [
      leg.to_latitude as number,
      leg.to_longitude as number,
    ]
    const mode = (leg.mode || 'flight').toLowerCase()
    const pairKey = [
      leg.from_city.trim().toLowerCase(),
      leg.to_city.trim().toLowerCase(),
    ]
      .sort()
      .join('|')
    const pairIdx = seenPairs.get(pairKey) ?? 0
    seenPairs.set(pairKey, pairIdx + 1)

    const legId = `leg-${idx}-${leg.from_city}-${leg.to_city}`
    const override = routedPaths?.get(legId)

    const path =
      mode === 'flight' || mode === 'vessel'
        ? buildCurvedArcPoints(from, to, pairIdx === 0 ? 1 : -0.75)
        : override?.path && override.path.length >= 2
          ? override.path
          : buildLocalPathPoints(from, to, 22)

    const durationPart = leg.estimated_duration_hours
      ? `~${leg.estimated_duration_hours.toFixed(1)}h`
      : ''
    const distPart = leg.estimated_distance_km
      ? `${Math.round(leg.estimated_distance_km).toLocaleString()} km`
      : ''
    const sublabel = [mode.toUpperCase(), durationPart, distPart]
      .filter(Boolean)
      .join(' · ')

    steps.push({
      id: legId,
      kind: 'intercity',
      dayIndex: leg.departure_day ?? 1,
      mode,
      fromCity: leg.from_city,
      toCity: leg.to_city,
      path,
      label: `${leg.from_city} → ${leg.to_city}`,
      sublabel: `Day ${leg.departure_day ?? 1} · ${sublabel}`,
    })
  }

  for (const dayIdx of targetDays) {
    const isLastDay = dayIdx === maxTripDay && allSortedDays.length > 1
    const dayLegs = validLegs
      .map((leg, idx) => ({ leg, idx }))
      .filter(({ leg }) => leg.departure_day === dayIdx)

    const preLegs = isLastDay ? [] : dayLegs
    const postLegs = isLastDay ? dayLegs : []

    preLegs.forEach(({ leg, idx }) => pushLegStep(leg, idx))

    const dayPoints = validPoints.filter((p) => p.dayIndex === dayIdx)
    const chain = buildDayWaypointChain(dayPoints)

    if (chain.length === 1) {
      const only = chain[0]
      steps.push({
        id: `day-${dayIdx}-spot-0`,
        kind: 'spot_only',
        dayIndex: dayIdx,
        city: only.city,
        coord: only.coord,
        label: only.name,
        sublabel: `Day ${dayIdx}${only.city ? ` · ${only.city}` : ''} · ${only.theme}`,
      })
    } else if (chain.length >= 2) {
      for (let i = 0; i < chain.length - 1; i += 1) {
        const fromWp = chain[i]
        const toWp = chain[i + 1]
        const hopId = `day-${dayIdx}-hop-${i}`
        const override = routedPaths?.get(hopId)
        const travelMode = override?.mode ?? 'foot'
        const path =
          override?.path && override.path.length >= 2
            ? override.path
            : buildLocalPathPoints(fromWp.coord, toWp.coord)

        const metricParts: string[] = []
        if (override?.durationSeconds) {
          const mins = Math.max(1, Math.round(override.durationSeconds / 60))
          metricParts.push(`${mins} min`)
        }
        if (override?.distanceMeters) {
          metricParts.push(
            override.distanceMeters >= 1000
              ? `${(override.distanceMeters / 1000).toFixed(1)} km`
              : `${Math.round(override.distanceMeters)} m`,
          )
        }
        const modePrefix = travelMode === 'car' ? 'Drive' : 'Walk'
        const detail =
          metricParts.length > 0
            ? `${modePrefix} · ${metricParts.join(' · ')}`
            : toWp.theme

        steps.push({
          id: hopId,
          kind: 'local',
          dayIndex: dayIdx,
          city: toWp.city || fromWp.city,
          fromName: fromWp.name,
          toName: toWp.name,
          travelMode,
          path,
          label: `${fromWp.name} → ${toWp.name}`,
          sublabel: `Day ${dayIdx}${toWp.city ? ` · ${toWp.city}` : ''} · ${detail}`,
        })
      }
    }

    postLegs.forEach(({ leg, idx }) => pushLegStep(leg, idx))
  }

  if (scopeDay === 'all') {
    validLegs.forEach((leg, idx) => {
      if (!usedLegIndexes.has(idx)) {
        pushLegStep(leg, idx)
      }
    })
  }

  return steps
}

3. Changes in frontend/src/components/map/TripPlaybackController.tsx

Add scopeDay support and reflect step.travelMode ('car' vs 'foot') for local hops:

    In Props & destructuring:
    type Props = {
  map: any
  steps: TripPlaybackStep[]
  scopeDay?: number | 'all'
  isDark: boolean
  externalStopSignal?: number
  onActiveDayChange?: (dayIndex: number | 'all') => void
  onPlayingChange?: (playing: boolean) => void
}

export default function TripPlaybackController({
  map,
  steps,
  scopeDay = 'all',
  isDark,
  externalStopSignal = 0,
  onActiveDayChange,
  onPlayingChange,
}: Props) {

  Add a scopeDayRef and guard onActiveDayChangeRef so single-day playback stays locked on that day:
  const scopeDayRef = useRef<number | 'all'>(scopeDay)
scopeDayRef.current = scopeDay

// Inside stopPlayback:
if (resetMapToAll && scopeDayRef.current === 'all') {
  onActiveDayChangeRef.current?.('all')
}

// Inside runStep (replace the 3 onActiveDayChangeRef.current?.(...) calls):
if (scopeDayRef.current === 'all') {
  onActiveDayChangeRef.current?.(
    step.kind === 'intercity' ? 'all' : step.dayIndex,
  )
}

Show 🚗 vs 🚶 for local steps & update the Play button label:
// Inside runStep:
const mode =
  step.kind === 'intercity'
    ? step.mode
    : step.travelMode === 'car'
      ? 'car'
      : 'walk'

// Near the bottom for modeIcon:
const modeIcon =
  activeStep.kind === 'intercity'
    ? activeStep.mode === 'flight'
      ? '✈️'
      : activeStep.mode === 'train'
        ? '🚆'
        : activeStep.mode === 'car'
          ? '🚗'
          : '⛴️'
    : activeStep.kind === 'local'
      ? activeStep.travelMode === 'car'
        ? '🚗'
        : '🚶'
      : '📍'

<>
  <Play className="h-3.5 w-3.5" />
  {scopeDay === 'all' ? 'Play Trip' : `Play Day ${scopeDay}`}
</>

4. Changes in frontend/src/components/TripRouteMap.tsx

Here are the exact additions to wire everything together:

    Imports & tile URL fallback (fixes the blank gray tiles when VITE_CARTO_API_KEY is unset):
    import {
  buildCurvedArcPoints,
  buildDayWaypointChain,
  buildLocalPathPoints,
  buildTripPlaybackSteps,
} from '../utils/mapGeometry'
import type {
  DayWaypoint,
  LatLngTuple,
  RoutedPathOverride,
} from '../utils/mapGeometry'
import {
  fetchStreetRouteLegs,
  formatDistance,
  formatDuration,
  googleMapsDirectionsUrl,
  suggestLandMode,
} from '../utils/streetRouting'
import type { LandTravelMode, RoutedLeg } from '../utils/streetRouting'

const CARTO_API_KEY = import.meta.env.VITE_CARTO_API_KEY
const CARTO_LIGHT_URL = CARTO_API_KEY
  ? `https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(CARTO_API_KEY)}`
  : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const CARTO_DARK_URL = CARTO_API_KEY
  ? `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(CARTO_API_KEY)}`
  : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const CARTO_ATTRIBUTION = CARTO_API_KEY
  ? '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
  : '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'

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

// Ordered waypoints for the currently selected single day (Hotel -> Spots & Meals)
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

// Reset day-specific selection when switching days
useEffect(() => {
  setLandModeOverride(null)
  setHighlightedLegIdx(null)
  setExpandedGuideLegIdx(null)
}, [activeDay])

// Fetch real OSRM street routes for the active day (1 batched request)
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
  ).then((legs) => {
    if (!controller.signal.aborted) {
      setDayRoutedLegs(legs ?? [])
      setRoutingLoading(false)
    }
  })
  return () => controller.abort()
}, [activeDay, activeDayChain, effectiveLandMode])

// Fetch real highway routes for intercity 'car' legs (keep arcs for flights/vessels)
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
}, [validLegs])

// Merge street routes into playback steps & scope playback to activeDay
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

const playbackSteps = useMemo(
  () =>
    buildTripPlaybackSteps(validPoints, validLegs, {
      scopeDay: activeDay,
      routedPaths: routedPathsForPlayback,
    }),
  [activeDay, routedPathsForPlayback, validLegs, validPoints],
)

Add day waypoint chain + OSRM street routing state inside TripRouteMap:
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

// Ordered waypoints for the currently selected single day (Hotel -> Spots & Meals)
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

// Reset day-specific selection when switching days
useEffect(() => {
  setLandModeOverride(null)
  setHighlightedLegIdx(null)
  setExpandedGuideLegIdx(null)
}, [activeDay])

// Fetch real OSRM street routes for the active day (1 batched request)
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
  ).then((legs) => {
    if (!controller.signal.aborted) {
      setDayRoutedLegs(legs ?? [])
      setRoutingLoading(false)
    }
  })
  return () => controller.abort()
}, [activeDay, activeDayChain, effectiveLandMode])

// Fetch real highway routes for intercity 'car' legs (keep arcs for flights/vessels)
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
}, [validLegs])

// Merge street routes into playback steps & scope playback to activeDay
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

const playbackSteps = useMemo(
  () =>
    buildTripPlaybackSteps(validPoints, validLegs, {
      scopeDay: activeDay,
      routedPaths: routedPathsForPlayback,
    }),
  [activeDay, routedPathsForPlayback, validLegs, validPoints],
)

Draw real street polylines + midpoint time/distance badges in the map rendering useEffect:

    For intercity legs, replace const arcPoints = ... with:
    const legRouteKey = `leg-${legIdx}-${leg.from_city}-${leg.to_city}`
const carRoute = mode === 'car' ? carIntercityRoutes.get(legRouteKey) : null
const arcPoints =
  mode === 'flight' || mode === 'vessel'
    ? buildCurvedArcPoints(fromCoord, toCoord, pairIdx === 0 ? 1 : -0.75)
    : carRoute?.path ?? [fromCoord, toCoord]
    (Use validLegs.indexOf(leg) as legIdx so the key matches even when filtered by day.)

For local day routes, replace the spotsByDay.forEach(...) block when activeDay !== 'all':
if (activeDay !== 'all' && activeDayChain.length >= 2) {
  const routeColor =
    effectiveLandMode === 'car'
      ? isDark
        ? '#7c92ff'
        : '#4262ff'
      : '#0fbcb0'

  for (let i = 0; i < activeDayChain.length - 1; i += 1) {
    const routed = dayRoutedLegs[i]
    const segPoints =
      routed?.path ??
      buildLocalPathPoints(activeDayChain[i].coord, activeDayChain[i + 1].coord)
    const isHighlighted = highlightedLegIdx === i

    // Crisp road casing underneath real street routes for visibility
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
      opacity:
        highlightedLegIdx != null && !isHighlighted ? 0.35 : 0.95,
      dashArray: routed ? undefined : '5, 8',
      className: routed ? undefined : 'miro-map-local-flow',
    }).addTo(group)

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
      badge.on('click', () => {
        setHighlightedLegIdx((prev) => (prev === i ? null : i))
        setExpandedGuideLegIdx(i)
      })
      badge.addTo(group)
    }

    line.on('click', () => {
      setHighlightedLegIdx((prev) => (prev === i ? null : i))
      setExpandedGuideLegIdx(i)
    })
  }
} else if (validLegs.length === 0) {
  // Keep existing fallback when Full Route has no intercity legs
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
(Don't forget to add activeDayChain, carIntercityRoutes, dayRoutedLegs, effectiveLandMode, and highlightedLegIdx to that useEffect's dependency array — and skip refitting full bounds when only highlightedLegIdx changes so clicking a leg doesn't jump away.)

Add the 🚶 Walk / 🚗 Drive toggle & collapsible Turn-by-Turn Route Guide UI in JSX:

    Pass scopeDay={activeDay} to <TripPlaybackController />.

    Next to Recenter, render the mode toggle + guide toggle when activeDay !== 'all' && activeDayChain.length >= 2:
    {activeDay !== 'all' && activeDayChain.length >= 2 && (
  <div className="flex items-center gap-1.5">
    <div className="inline-flex rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] p-0.5 text-xs">
      <button
        type="button"
        onClick={() => setLandModeOverride('foot')}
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
        onClick={() => setLandModeOverride('car')}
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
      onClick={() => setShowRouteGuide((v) => !v)}
    >
      {showRouteGuide ? 'Hide Guide' : 'Route Guide'}
    </Button>
  </div>
)}

Wrap the map container in a responsive split layout so the Day Route Guide sits neatly beside the map on desktop (and underneath on mobile) when a single day is selected:

<div
  className={
    fillHeight
      ? 'grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[1fr_320px]'
      : 'grid grid-cols-1 gap-3 lg:grid-cols-[1fr_320px]'
  }
  style={
    !(activeDay !== 'all' && showRouteGuide && activeDayChain.length >= 2)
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

  {activeDay !== 'all' && showRouteGuide && activeDayChain.length >= 2 && (
    <aside className="flex min-h-0 flex-col rounded-xl border border-[var(--miro-hairline)] bg-[var(--miro-surface)] overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--miro-hairline-soft)] px-3.5 py-2.5 text-xs font-semibold text-[var(--miro-ink-deep)]">
        <span>
          🧭 Day {activeDay} Guide ({activeDayChain.length - 1} hops)
        </span>
        {routingLoading && (
          <span className="font-normal text-[var(--miro-slate)]">
            Routing…
          </span>
        )}
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-[var(--miro-hairline-soft)]">
        {activeDayChain.slice(0, -1).map((fromWp, idx) => {
          const toWp = activeDayChain[idx + 1]
          const routed = dayRoutedLegs[idx]
          const isExpanded = expandedGuideLegIdx === idx
          const isSelected = highlightedLegIdx === idx
          const iconFor = (wp: DayWaypoint) =>
            wp.kind === 'hotel'
              ? '🏨'
              : wp.kind === 'meal'
                ? '🍽️'
                : `${wp.spotNumber ?? '📍'}.`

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
                    setHighlightedLegIdx(isSelected ? null : idx)
                    setExpandedGuideLegIdx(isExpanded ? null : idx)
                    if (routed && mapInstance.current && window.L) {
                      mapInstance.current.flyToBounds(
                        window.L.latLngBounds(routed.path),
                        { padding: [60, 60], maxZoom: 16, duration: 0.5 },
                      )
                    }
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
  )}
</div>

Summary of What This Gives You

    On Day 4 · Madrid, the map background loads cleanly, draws real Madrid streets connecting your Hotel → Spot 1 → Restaurants, stamps 🚶 12 min · 950 m badges onto each street segment, opens a clickable turn-by-turn Day 4 Guide with Google Maps Navigate ↗ links, and clicking Play Day 4 smoothly walks/drives along the exact streets for Day 4 only.

    On Full Route, your curved dashed flight arcs (✈️) and vessel arcs (⛴️) remain intact, while any car road-trip legs follow real highways, and Play Trip replays the full journey.