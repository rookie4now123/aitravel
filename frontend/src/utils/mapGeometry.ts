import type { TravelLeg } from '../types'
import { haversineKm } from './streetRouting'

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
 * Order a single day's map points into a chronological itinerary chain:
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

  if (hotel) {
    pushPoint(hotel)
  }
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

/**
 * Generate a smooth quadratic Bezier arc between two lat/lng coordinates.
 * Arches northward/perpendicularly for natural great-circle flight visuals.
 */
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

/**
 * Gentle curved path for short street-level Hotel -> Spot hops.
 */
export function buildLocalPathPoints(
  from: LatLngTuple,
  to: LatLngTuple,
  segments = 18,
): LatLngTuple[] {
  return buildCurvedArcPoints(from, to, 0.35, segments)
}

/**
 * Compute clockwise compass bearing (0 deg = North/Up, 90 deg = East/Right) on Web Mercator,
 * so a North-pointing SVG plane rotates accurately along the tangent of any arc.
 */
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
 * Sample a point, tangent heading, and progressive trail slice along `path` at t in [0, 1],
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
    if (targetDist < cumDist[i + 1]) {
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

/**
 * Build a chronological door-to-door playback sequence interleaving inter-city legs
 * with daily Hotel -> Breakfast -> Spots/Lunch -> Dinner hops.
 */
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

    // Outbound / transfer legs run BEFORE that day's local stops; return-home leg on the final day runs AFTER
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

function findLegAnchorForDay(
  dayIndex: number,
  dayPoints: MinimalMapPoint[],
  validLegs: TravelLeg[],
): LatLngTuple | null {
  const dayCity = dayPoints
    .map((p) => (p.city || '').trim().toLowerCase())
    .find(Boolean)

  if (dayCity) {
    for (const leg of validLegs) {
      if (
        leg.to_city.trim().toLowerCase() === dayCity &&
        typeof leg.to_latitude === 'number' &&
        typeof leg.to_longitude === 'number'
      ) {
        return [leg.to_latitude, leg.to_longitude]
      }
    }
    for (const leg of validLegs) {
      if (
        leg.from_city.trim().toLowerCase() === dayCity &&
        typeof leg.from_latitude === 'number' &&
        typeof leg.from_longitude === 'number'
      ) {
        return [leg.from_latitude, leg.from_longitude]
      }
    }
  }

  const dayLeg = validLegs.find(
    (leg) =>
      leg.departure_day === dayIndex &&
      typeof leg.to_latitude === 'number' &&
      typeof leg.to_longitude === 'number',
  )
  return dayLeg
    ? [dayLeg.to_latitude as number, dayLeg.to_longitude as number]
    : null
}

function findClusterAnchor(dayPoints: MinimalMapPoint[]): LatLngTuple | null {
  if (dayPoints.length < 2) {
    return null
  }
  let bestPoint: MinimalMapPoint | null = null
  let bestScore = Infinity
  let bestIsSpot = false

  for (let i = 0; i < dayPoints.length; i += 1) {
    const candidate = dayPoints[i]
    const candCoord: LatLngTuple = [
      candidate.latitude as number,
      candidate.longitude as number,
    ]
    let totalDist = 0
    for (let j = 0; j < dayPoints.length; j += 1) {
      if (i === j) continue
      const other = dayPoints[j]
      totalDist += haversineKm(candCoord, [
        other.latitude as number,
        other.longitude as number,
      ])
    }
    const isSpot = (candidate.kind ?? 'spot') === 'spot'
    if (
      totalDist < bestScore - 1e-6 ||
      (Math.abs(totalDist - bestScore) <= 1e-6 && isSpot && !bestIsSpot)
    ) {
      bestScore = totalDist
      bestPoint = candidate
      bestIsSpot = isSpot
    }
  }

  return bestPoint
    ? [bestPoint.latitude as number, bestPoint.longitude as number]
    : null
}

/**
 * Filter out geocoded day pins that sit far outside their day's city cluster
 * or inter-city arrival anchor (e.g., an out-of-continent hotel match).
 */
export function filterOutlierDayPoints<T extends MinimalMapPoint>(
  points: T[],
  intercityLegs: TravelLeg[] = [],
  maxCityDistanceKm = 80,
): T[] {
  const valid = points.filter(
    (p) =>
      typeof p.latitude === 'number' &&
      typeof p.longitude === 'number' &&
      !Number.isNaN(p.latitude) &&
      !Number.isNaN(p.longitude),
  )
  if (valid.length === 0) {
    return []
  }

  const byDay = new Map<number, T[]>()
  for (const pt of valid) {
    const arr = byDay.get(pt.dayIndex) ?? []
    arr.push(pt)
    byDay.set(pt.dayIndex, arr)
  }

  const keptKeys = new Set<string>()
  byDay.forEach((dayPoints, dayIndex) => {
    const anchor =
      findLegAnchorForDay(dayIndex, dayPoints, intercityLegs) ??
      findClusterAnchor(dayPoints)
    for (const pt of dayPoints) {
      if (
        !anchor ||
        haversineKm([pt.latitude as number, pt.longitude as number], anchor) <=
          maxCityDistanceKm
      ) {
        keptKeys.add(`${pt.dayIndex}:${pt.key}`)
      }
    }
  })

  return valid.filter((pt) => keptKeys.has(`${pt.dayIndex}:${pt.key}`))
}
