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

export interface OsrmEndpointBases {
  foot: string
  car: string
}

const DEFAULT_OSRM_BASES: OsrmEndpointBases = {
  foot: 'https://routing.openstreetmap.de/routed-foot/route/v1/foot',
  car: 'https://routing.openstreetmap.de/routed-car/route/v1/driving',
}

interface OsrmManeuver {
  type?: string
  modifier?: string
  exit?: number
}

interface OsrmStep {
  name?: string
  distance?: number
  duration?: number
  maneuver?: OsrmManeuver
  geometry?: {
    coordinates?: Array<[number, number]>
  }
}

interface OsrmLeg {
  distance?: number
  duration?: number
  steps?: OsrmStep[]
}

interface OsrmRouteResponse {
  routes?: Array<{
    legs?: OsrmLeg[]
  }>
}

const ROUTE_CACHE_MAX_ENTRIES = 200
const routeCache = new Map<string, RoutedLeg[]>()

export function clearStreetRouteCache(): void {
  routeCache.clear()
}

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
  if (waypoints.length < 2) {
    return 'foot'
  }
  let maxHopKm = 0
  for (let i = 0; i < waypoints.length - 1; i += 1) {
    maxHopKm = Math.max(maxHopKm, haversineKm(waypoints[i], waypoints[i + 1]))
  }
  return maxHopKm > 2.5 ? 'car' : 'foot'
}

function formatManeuver(step: OsrmStep): string {
  const type = step.maneuver?.type ?? 'continue'
  const modifier = step.maneuver?.modifier ?? ''
  const road = step.name?.trim() || ''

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
  endpointBases: OsrmEndpointBases = DEFAULT_OSRM_BASES,
): Promise<RoutedLeg[] | null> {
  if (waypoints.length < 2 || typeof fetch !== 'function') {
    return null
  }

  const baseUrl = (
    mode === 'car' ? endpointBases.car : endpointBases.foot
  ).replace(/\/+$/, '')
  const cacheKey = `${baseUrl}:${mode}:${waypoints
    .map(([lat, lng]) => `${lat.toFixed(4)},${lng.toFixed(4)}`)
    .join(';')}`
  const cached = routeCache.get(cacheKey)
  if (cached) {
    routeCache.delete(cacheKey)
    routeCache.set(cacheKey, cached)
    return cached
  }

  // OSRM expects lng,lat order
  const coords = waypoints.map(([lat, lng]) => `${lng},${lat}`).join(';')
  const url = `${baseUrl}/${coords}?overview=false&steps=true&geometries=geojson`

  try {
    const res = await fetch(url, { signal })
    if (!res.ok) {
      return null
    }
    const data = (await res.json()) as OsrmRouteResponse
    const route = data.routes?.[0]
    if (!route?.legs?.length) {
      return null
    }

    const legs: RoutedLeg[] = route.legs.map((leg, idx) => {
      const path: LatLngTuple[] = []
      const steps: RouteInstructionStep[] = []

      for (const s of leg.steps ?? []) {
        const geoCoords = s.geometry?.coordinates ?? []
        for (const [lng, lat] of geoCoords) {
          const prev = path.at(-1)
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

    if (routeCache.size >= ROUTE_CACHE_MAX_ENTRIES) {
      const oldestKey = routeCache.keys().next().value
      if (oldestKey !== undefined) {
        routeCache.delete(oldestKey)
      }
    }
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
