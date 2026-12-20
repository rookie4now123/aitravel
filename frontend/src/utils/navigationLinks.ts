import type { DayPlan } from '../types'

export const MAX_GOOGLE_WAYPOINTS = 9
export const MAX_GOOGLE_STOPS_PER_URL = 11

export type RouteTravelMode = 'walking' | 'transit' | 'driving'

export interface RouteStop {
  name: string
  address?: string | null
  latitude?: number | null
  longitude?: number | null
}

export interface GoogleMapsDayChunk {
  partIndex: number
  totalParts: number
  stopCount: number
  url: string
}

function hasValidCoordinates(stop: RouteStop): boolean {
  return (
    typeof stop.latitude === 'number' &&
    Number.isFinite(stop.latitude) &&
    typeof stop.longitude === 'number' &&
    Number.isFinite(stop.longitude)
  )
}

export function formatRouteStopQuery(stop: RouteStop): string {
  if (hasValidCoordinates(stop)) {
    return `${stop.latitude},${stop.longitude}`
  }
  return [stop.name, stop.address]
    .map((part) => (part ?? '').trim())
    .filter(Boolean)
    .join(', ')
}

export function inferDayTravelMode(day: DayPlan): RouteTravelMode {
  for (const item of day.transport) {
    const mode = item.mode.toLowerCase()
    if (/car|taxi|drive|driving|uber|rideshare/.test(mode)) {
      return 'driving'
    }
    if (/transit|metro|subway|train|tram|bus|rail|ferry/.test(mode)) {
      return 'transit'
    }
  }
  return 'walking'
}

export function extractDayRouteStops(
  day: DayPlan,
  fallbackCity: string,
): RouteStop[] {
  const defaultCity = (day.city ?? fallbackCity).trim() || null
  const ordered: RouteStop[] = []

  const pushStop = (
    name: string,
    rawAddress: string | null | undefined,
    latitude: number | null | undefined,
    longitude: number | null | undefined,
  ) => {
    const trimmedName = name.trim()
    if (!trimmedName) {
      return
    }
    const cleanAddress = (rawAddress ?? '').trim() || null
    const stop: RouteStop = {
      name: trimmedName,
      latitude,
      longitude,
      address:
        cleanAddress ??
        (typeof latitude === 'number' && typeof longitude === 'number'
          ? null
          : defaultCity),
    }
    const key = formatRouteStopQuery(stop).toLowerCase()
    const prev = ordered.at(-1)
    if (prev && formatRouteStopQuery(prev).toLowerCase() === key) {
      return
    }
    ordered.push(stop)
  }

  if (day.hotel) {
    pushStop(
      day.hotel.name,
      day.hotel.address || day.hotel.location,
      day.hotel.latitude,
      day.hotel.longitude,
    )
  }

  const breakfasts = day.meals.filter((meal) => {
    const label = `${meal.meal_type} ${meal.name}`.toLowerCase()
    return label.includes('breakfast') || label.includes('brunch')
  })
  const lunches = day.meals.filter((meal) => {
    const label = `${meal.meal_type} ${meal.name}`.toLowerCase()
    return label.includes('lunch') || label.includes('midday')
  })
  const laterMeals = day.meals.filter(
    (meal) => !breakfasts.includes(meal) && !lunches.includes(meal),
  )

  for (const meal of breakfasts) {
    pushStop(meal.name, meal.address, meal.latitude, meal.longitude)
  }

  const sightseeingSpots = day.spots.filter(
    (spot) => !spot.kind || spot.kind === 'sightseeing',
  )
  const lunchInsertIdx = Math.ceil(sightseeingSpots.length / 2)

  sightseeingSpots.forEach((spot, idx) => {
    pushStop(
      spot.name,
      spot.address || spot.location,
      spot.latitude,
      spot.longitude,
    )
    if (idx + 1 === lunchInsertIdx) {
      for (const meal of lunches) {
        pushStop(meal.name, meal.address, meal.latitude, meal.longitude)
      }
    }
  })

  if (sightseeingSpots.length === 0) {
    for (const meal of lunches) {
      pushStop(meal.name, meal.address, meal.latitude, meal.longitude)
    }
  }

  for (const meal of laterMeals) {
    pushStop(meal.name, meal.address, meal.latitude, meal.longitude)
  }

  return ordered
}

export function buildGoogleMapsDayUrl(
  stops: RouteStop[],
  travelMode: RouteTravelMode = 'walking',
): string | null {
  if (stops.length === 0) {
    return null
  }

  if (stops.length === 1) {
    const query = encodeURIComponent(formatRouteStopQuery(stops[0]))
    return `https://www.google.com/maps/search/?api=1&query=${query}`
  }

  // Google Maps directions URLs accept origin, destination, and up to 9 waypoints.
  const capped = stops.slice(0, MAX_GOOGLE_STOPS_PER_URL)
  const origin = formatRouteStopQuery(capped[0])
  const destination = formatRouteStopQuery(capped[capped.length - 1])
  const params = new URLSearchParams({
    api: '1',
    origin,
    destination,
    travelmode: travelMode,
  })
  const intermediate = capped.slice(1, -1).map(formatRouteStopQuery)
  if (intermediate.length > 0) {
    params.set('waypoints', intermediate.join('|'))
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`
}

export function buildGoogleMapsDayChunks(
  stops: RouteStop[],
  travelMode: RouteTravelMode = 'walking',
): GoogleMapsDayChunk[] {
  if (stops.length === 0) {
    return []
  }

  if (stops.length <= MAX_GOOGLE_STOPS_PER_URL) {
    const url = buildGoogleMapsDayUrl(stops, travelMode)
    return url
      ? [{ partIndex: 1, totalParts: 1, stopCount: stops.length, url }]
      : []
  }

  const slices: RouteStop[][] = []
  const step = MAX_GOOGLE_STOPS_PER_URL - 1
  for (let start = 0; start < stops.length; start += step) {
    const slice = stops.slice(start, start + MAX_GOOGLE_STOPS_PER_URL)
    if (slice.length > 1 || slices.length === 0) {
      slices.push(slice)
    }
    if (start + MAX_GOOGLE_STOPS_PER_URL >= stops.length) {
      break
    }
  }

  const totalParts = slices.length
  return slices.map((slice, idx) => ({
    partIndex: idx + 1,
    totalParts,
    stopCount: slice.length,
    url: buildGoogleMapsDayUrl(slice, travelMode) ?? '',
  }))
}
