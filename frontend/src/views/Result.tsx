import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import '../i18n'
import TripRouteMap from '../components/TripRouteMap'
import type { TripMapPoint } from '../components/TripRouteMap'
import AiAdjustmentCard from '../components/result/AiAdjustmentCard'
import {
  BudgetSummaryCard,
  DayExpensesCard,
} from '../components/result/BudgetBreakdownSection'
import DailyItinerarySection from '../components/result/DailyItinerarySection'
import IntercityLegsSection from '../components/result/IntercityLegsSection'
import ResultOverview from '../components/result/ResultOverview'
import ResultSidebar from '../components/result/ResultSidebar'
import WeatherForecastCard from '../components/result/WeatherForecastCard'
import {
  fetchWeatherForecast,
  getMarkdownExportUrl,
  getPdfExportUrl,
  saveTrip,
} from '../services/api'
import type {
  AgentRunMetrics,
  GuestMemoryItem,
  Itinerary,
  WeatherForecastResponse,
} from '../types'
import { prefersReducedMotion } from '../utils/motion'

type Props = {
  itinerary: Itinerary | null
  activeUserId: string | null
  guestMemories: GuestMemoryItem[]
  latestRunMetrics: AgentRunMetrics | null
  accentBarClass?: string | null
  isDirty: boolean
  onBackHome: () => void
  onViewHistory: () => void
  onUpdated: (itinerary: Itinerary) => void
  onSaved: () => void
}

export default function Result({
  itinerary,
  activeUserId,
  guestMemories,
  latestRunMetrics,
  accentBarClass,
  isDirty,
  onBackHome,
  onViewHistory,
  onUpdated,
  onSaved,
}: Props) {
  const { t, i18n } = useTranslation()
  const [saving, setSaving] = useState(false)
  const [exportingPdf, setExportingPdf] = useState(false)
  const [exportingMarkdown, setExportingMarkdown] = useState(false)
  const [selectedMapDay, setSelectedMapDay] = useState<number | 'all'>('all')

  const [weatherByCity, setWeatherByCity] = useState<
    Record<string, WeatherForecastResponse>
  >({})
  const [selectedWeatherCity, setSelectedWeatherCity] = useState('')
  const [weatherLoading, setWeatherLoading] = useState(false)
  const [weatherError, setWeatherError] = useState('')

  const [highlightedDay, setHighlightedDay] = useState<{
    dayIndex: number
    tick: number
  } | null>(null)

  useEffect(() => {
    if (itinerary?.trip_id) {
      setSelectedMapDay('all')
    }
  }, [itinerary?.trip_id])

  const weatherCities = useMemo(() => {
    if (!itinerary) {
      return []
    }
    const list: string[] = []
    const candidates = [
      ...itinerary.destinations,
      ...itinerary.days.map((d) => d.city || ''),
    ]
    for (const raw of candidates) {
      const city = raw.trim()
      if (
        city &&
        !list.some((existing) => existing.toLowerCase() === city.toLowerCase())
      ) {
        list.push(city)
      }
    }
    if (list.length === 0 && itinerary.destination) {
      list.push(itinerary.destination.split('→')[0].trim())
    }
    return list
  }, [itinerary])

  const weatherKey = weatherCities.join('|')

  useEffect(() => {
    if (weatherCities.length === 0) {
      setWeatherByCity({})
      setSelectedWeatherCity('')
      return
    }

    setSelectedWeatherCity((prev) =>
      prev && weatherCities.includes(prev) ? prev : weatherCities[0],
    )

    let cancelled = false
    async function loadAllWeather() {
      setWeatherLoading(true)
      setWeatherError('')
      const nextMap: Record<string, WeatherForecastResponse> = {}
      try {
        await Promise.all(
          weatherCities.map(async (city) => {
            try {
              const resp = await fetchWeatherForecast(city)
              nextMap[city] = resp
            } catch {
              // skip individual failed city so other stops still display
            }
          }),
        )
        if (!cancelled) {
          setWeatherByCity(nextMap)
          if (Object.keys(nextMap).length === 0) {
            setWeatherError(t('result.weatherError'))
          }
        }
      } finally {
        if (!cancelled) {
          setWeatherLoading(false)
        }
      }
    }

    void loadAllWeather()
    return () => {
      cancelled = true
    }
  }, [weatherKey, i18n.language, t])

  const mapPoints = useMemo<TripMapPoint[]>(() => {
    if (!itinerary) {
      return []
    }
    const pts: TripMapPoint[] = []
    for (const day of itinerary.days) {
      for (const spot of day.spots) {
        pts.push({
          key: `spot-${day.day_index}-${spot.name}`,
          dayIndex: day.day_index,
          city: day.city,
          date: day.date || 'TBA',
          theme: day.theme || 'Explore',
          name: spot.name,
          address:
            spot.address || spot.location || day.city || itinerary.destination,
          latitude: spot.latitude,
          longitude: spot.longitude,
          poiId: spot.poi_id,
          imageUrl: spot.image_url,
          description: spot.description || '',
          kind: 'spot',
        })
      }
      if (
        day.hotel &&
        day.hotel.latitude != null &&
        day.hotel.longitude != null
      ) {
        pts.push({
          key: `hotel-${day.day_index}-${day.hotel.name}`,
          dayIndex: day.day_index,
          city: day.city,
          date: day.date || 'TBA',
          theme: 'Accommodation',
          name: day.hotel.name,
          address: day.hotel.address || day.hotel.location || day.city || '',
          latitude: day.hotel.latitude,
          longitude: day.hotel.longitude,
          description: day.hotel.level ? `${day.hotel.level} hotel` : 'Hotel',
          kind: 'hotel',
        })
      }
    }
    return pts
  }, [itinerary])

  const dayCities = useMemo(() => {
    const map: Record<number, string> = {}
    if (!itinerary) {
      return map
    }
    for (const day of itinerary.days) {
      if (day.city) {
        map[day.day_index] = day.city
      }
    }
    return map
  }, [itinerary])

  const focusableDays = useMemo(() => {
    const set = new Set<number>()
    if (!itinerary) {
      return set
    }
    const legCities = new Set<string>()
    const legDays = new Set<number>()
    for (const leg of itinerary.intercity_legs) {
      if (leg.from_latitude != null && leg.from_longitude != null) {
        legCities.add(leg.from_city.trim().toLowerCase())
        if (leg.departure_day != null) {
          legDays.add(leg.departure_day)
        }
      }
      if (leg.to_latitude != null && leg.to_longitude != null) {
        legCities.add(leg.to_city.trim().toLowerCase())
        if (leg.departure_day != null) {
          legDays.add(leg.departure_day)
        }
      }
    }
    for (const day of itinerary.days) {
      const hasSpot = day.spots.some(
        (s) =>
          typeof s.latitude === 'number' && typeof s.longitude === 'number',
      )
      const hasHotel =
        day.hotel != null &&
        typeof day.hotel.latitude === 'number' &&
        typeof day.hotel.longitude === 'number'
      const hasCityCoord = Boolean(
        day.city && legCities.has(day.city.trim().toLowerCase()),
      )
      if (hasSpot || hasHotel || hasCityCoord || legDays.has(day.day_index)) {
        set.add(day.day_index)
      }
    }
    return set
  }, [itinerary])

  async function openExport(kind: 'pdf' | 'markdown') {
    if (!itinerary) {
      return
    }
    const setBusy = kind === 'pdf' ? setExportingPdf : setExportingMarkdown
    const exportWindow = window.open('about:blank', '_blank')
    setBusy(true)
    try {
      await saveTrip(itinerary, activeUserId)
      onSaved()
      const url =
        kind === 'pdf'
          ? getPdfExportUrl(itinerary.trip_id)
          : getMarkdownExportUrl(itinerary.trip_id)
      if (exportWindow) {
        exportWindow.location.href = url
      } else {
        window.location.href = url
      }
    } catch (error) {
      console.error(error)
      exportWindow?.close()
      toast.error(
        `Failed to synchronize itinerary before exporting ${kind.toUpperCase()}.`,
      )
    } finally {
      setBusy(false)
    }
  }

  async function handleSave() {
    if (!itinerary) {
      return
    }
    setSaving(true)
    try {
      await saveTrip(itinerary, activeUserId)
      onSaved()
      toast.success(
        activeUserId
          ? `Itinerary saved to history for "${activeUserId}".`
          : 'Itinerary saved to history list.',
      )
    } catch (error) {
      console.error(error)
      toast.error('Failed to save itinerary.')
    } finally {
      setSaving(false)
    }
  }

  function handleFocusDayOnMap(dayIndex: number) {
    setSelectedMapDay((prev) => {
      const next = prev === dayIndex ? 'all' : dayIndex
      if (
        next !== 'all' &&
        typeof window !== 'undefined' &&
        window.innerWidth < 1280
      ) {
        document.getElementById('sec-map')?.scrollIntoView({
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        })
      }
      return next
    })
  }

  if (!itinerary) {
    return (
      <div className="flex items-center justify-center py-20">
        <Card className="w-full max-w-md rounded-[28px] border-[var(--miro-hairline)]">
          <CardContent className="text-center p-8 space-y-4">
            <span className="inline-block rounded-full bg-[var(--miro-surface-yellow)] px-3 py-1 text-xs font-semibold text-[var(--miro-yellow-dark)]">
              {t('result.emptyBadge')}
            </span>
            <h2 className="text-2xl font-medium text-[var(--miro-ink-deep)]">
              {t('result.emptyTitle')}
            </h2>
            <p className="text-sm text-[var(--miro-slate)] leading-relaxed">
              {t('result.emptyDescription')}
            </p>
            <Button onClick={onBackHome}>{t('result.goToWorkspace')}</Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-6 items-start">
      <ResultSidebar
        hasLegs={itinerary.intercity_legs.length > 0}
        saving={saving}
        isDirty={isDirty}
        exportingPdf={exportingPdf}
        exportingMarkdown={exportingMarkdown}
        onSave={handleSave}
        onExportPdf={() => void openExport('pdf')}
        onExportMarkdown={() => void openExport('markdown')}
        onBackHome={onBackHome}
        onViewHistory={onViewHistory}
      />

      <div className="space-y-6 min-w-0">
        <ResultOverview
          itinerary={itinerary}
          latestRunMetrics={latestRunMetrics}
          accentBarClass={accentBarClass}
        />

        <IntercityLegsSection legs={itinerary.intercity_legs} />

        <BudgetSummaryCard itinerary={itinerary} />

        <WeatherForecastCard
          weatherCities={weatherCities}
          weatherByCity={weatherByCity}
          selectedWeatherCity={selectedWeatherCity}
          weatherLoading={weatherLoading}
          weatherError={weatherError}
          onSelectCity={setSelectedWeatherCity}
        />

        {/* Split Daily Itinerary + Sticky Map on xl screens */}
        <div className="grid grid-cols-1 xl:grid-cols-[1.15fr_0.85fr] gap-6 items-start">
          <div className="order-2 xl:order-1 min-w-0">
            <DailyItinerarySection
              itinerary={itinerary}
              weatherByCity={weatherByCity}
              selectedMapDay={selectedMapDay}
              focusableDays={focusableDays}
              highlightedDay={highlightedDay}
              onFocusDayOnMap={handleFocusDayOnMap}
            />
          </div>

          <div
            id="sec-map"
            className="order-1 xl:order-2 xl:sticky xl:top-20 min-w-0"
          >
            <div className="miro-whiteboard-mockup overflow-hidden">
              <div className="px-6 py-4 border-b border-[var(--miro-hairline-soft)] flex items-center justify-between gap-2">
                <h3 className="text-[20px] font-medium text-[var(--miro-ink-deep)]">
                  🗺️ {t('result.interactiveMapTitle')}
                </h3>
                <span className="rounded-full bg-[var(--miro-surface)] border border-[var(--miro-hairline)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--miro-slate)]">
                  {t('result.liveCanvas')}
                </span>
              </div>
              <div className="p-5">
                <TripRouteMap
                  points={mapPoints}
                  intercityLegs={itinerary.intercity_legs}
                  origin={itinerary.origin}
                  dayCities={dayCities}
                  selectedDay={selectedMapDay}
                  onSelectDay={setSelectedMapDay}
                  height="420px"
                />
              </div>
            </div>
          </div>
        </div>

        <AiAdjustmentCard
          itinerary={itinerary}
          activeUserId={activeUserId}
          guestMemories={guestMemories}
          onUpdated={(updated, editedDayIndex) => {
            onUpdated(updated)
            if (editedDayIndex != null) {
              setHighlightedDay({ dayIndex: editedDayIndex, tick: Date.now() })
            }
          }}
        />

        <DayExpensesCard itinerary={itinerary} />
      </div>
    </div>
  )
}
