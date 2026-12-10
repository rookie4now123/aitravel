import i18n, { getCurrentLanguage } from '../i18n'
import type {
  AgentRunMetrics,
  Itinerary,
  WeatherForecastDay,
  WeatherForecastResponse,
} from '../types'
import { formatLocalDate } from './i18nHelpers'

export const TECHNICAL_NOTE_PREFIXES = [
  '[Agent',
  'Rule-based',
  'RAG',
  'Chroma',
  'LangChain',
  'Open-Meteo',
]

export const MODE_BADGE: Record<
  string,
  { emoji: string; label: string; style: string }
> = {
  flight: {
    emoji: '✈️',
    label: 'Flight',
    style:
      'bg-[var(--miro-surface-featured)] text-[var(--miro-blue)] border-[var(--miro-blue)]/25',
  },
  train: {
    emoji: '🚆',
    label: 'Train',
    style:
      'bg-[var(--miro-rose-light)] text-[#1c1c1e] dark:text-[var(--miro-ink)] border-[#e8a8d8]/45',
  },
  car: {
    emoji: '🚗',
    label: 'Road Trip / Car',
    style:
      'bg-[var(--miro-surface-yellow)] text-[var(--miro-yellow-dark)] border-[var(--miro-yellow-deep)]/35',
  },
  vessel: {
    emoji: '⛴️',
    label: 'Vessel / Ferry',
    style:
      'bg-[var(--miro-teal-light)] text-[var(--miro-moss-dark)] border-[var(--miro-teal)]/35',
  },
}

export function formatShortDate(dateText?: string | null): string {
  if (!dateText) {
    return i18n.t('common.tba')
  }
  const parts = dateText.split('-')
  if (parts.length !== 3) {
    return dateText
  }
  return `${parts[1]}-${parts[2]}`
}

export function formatWeatherDate(
  dateText?: string | null,
  week?: string | null,
  lang = getCurrentLanguage(),
): string {
  if (lang !== 'en' && dateText) {
    const localized = formatLocalDate(dateText, lang)
    if (localized && localized !== dateText) {
      return localized
    }
  }
  const weekdayMap: Record<string, string> = {
    '1': 'Mon',
    '2': 'Tue',
    '3': 'Wed',
    '4': 'Thu',
    '5': 'Fri',
    '6': 'Sat',
    '7': 'Sun',
  }
  const weekday = week ? weekdayMap[week] || week : ''
  return [formatShortDate(dateText), weekday].filter(Boolean).join(' · ')
}

export function formatTimestamp(
  value?: string | null,
  lang = getCurrentLanguage(),
): string {
  if (!value) {
    return i18n.t('common.tba')
  }
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    return value
  }
  return parsed.toLocaleString(lang, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function googleMapsLink(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`
}

export interface DayBudgetSummary {
  key: number
  title: string
  city?: string | null
  subtitle: string
  tickets: number
  meals: number
  transport: number
  hotel: number
  total: number
}

export function computeDayBudgets(itinerary: Itinerary): DayBudgetSummary[] {
  return itinerary.days.map((day) => {
    const tickets = day.spots.reduce(
      (sum, spot) => sum + (spot.estimated_cost ?? 0),
      0,
    )
    const meals = day.meals.reduce(
      (sum, meal) => sum + (meal.estimated_cost ?? 0),
      0,
    )
    const localTransport = day.transport.reduce(
      (sum, item) => sum + (item.estimated_cost ?? 0),
      0,
    )
    const intercityDayCost = itinerary.intercity_legs
      .filter((leg) => leg.departure_day === day.day_index)
      .reduce((sum, leg) => sum + leg.estimated_cost, 0)
    const transport = localTransport + intercityDayCost
    const hotel = day.hotel?.estimated_cost ?? 0
    const total = tickets + meals + transport + hotel

    return {
      key: day.day_index,
      title: `Day ${day.day_index}`,
      city: day.city,
      subtitle: day.theme || 'Daily Highlights',
      tickets,
      meals,
      transport,
      hotel,
      total,
    }
  })
}

export interface TrustSignals {
  badges: string[]
  criticText: string
  metricText: string
}

export function extractTrustSignals(
  itinerary: Itinerary,
  latestRunMetrics: AgentRunMetrics | null,
): TrustSignals {
  const notesText = itinerary.source_notes.join(' | ')
  const badges: string[] = []
  if (notesText.includes('fetch_weather_forecast'))
    badges.push('🌦 Weather-Adapted')
  if (notesText.includes('search_local_guide'))
    badges.push('📚 Hybrid Semantic RAG')
  if (notesText.includes('fetch_wikivoyage_guide'))
    badges.push('🌐 Live Wikivoyage')
  if (notesText.includes('search_places')) badges.push('📍 Venues Verified')
  if (notesText.includes('plan_intercity_route')) {
    badges.push('🛫 Inter-City Route Verified')
  }

  let criticText = ''
  const criticMatch = notesText.match(/\[Agent Critic\]\s*([^|]+)/)
  if (criticMatch) {
    criticText = criticMatch[1].trim()
  }

  let metricText = ''
  if (latestRunMetrics) {
    metricText = `⏱ ${(latestRunMetrics.total_duration_ms / 1000).toFixed(1)}s · ${latestRunMetrics.total_tokens.toLocaleString()} tok · $${latestRunMetrics.estimated_cost_usd.toFixed(5)}`
  } else {
    const mMatch = notesText.match(/\[Agent Metrics\]\s*([^|]+)/)
    if (mMatch) {
      metricText = mMatch[1].trim()
    }
  }

  return { badges, criticText, metricText }
}

export function findDayWeather(
  weatherByCity: Record<string, WeatherForecastResponse>,
  city?: string | null,
  date?: string | null,
  fallbackCity?: string,
): WeatherForecastDay | null {
  const targetCity = (city || fallbackCity || '').trim().toLowerCase()
  if (!targetCity) {
    return null
  }
  const matchedEntry = Object.entries(weatherByCity).find(
    ([key]) => key.trim().toLowerCase() === targetCity,
  )
  const forecast = matchedEntry?.[1]
  if (!forecast || forecast.days.length === 0) {
    return null
  }
  if (date) {
    const byDate = forecast.days.find((d) => d.date === date)
    if (byDate) {
      return byDate
    }
  }
  return forecast.days[0] ?? null
}
