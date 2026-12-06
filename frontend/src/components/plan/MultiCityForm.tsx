import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import {
  extractApiErrorMessage,
  generateTrip,
  streamTripWithAgent,
} from '../../services/api'
import { getListReflowTiming } from '../../utils/motion'
import type {
  AgentRunMetrics,
  DestinationStop,
  IntercityTransportMode,
  Itinerary,
  SseProgressEvent,
  TripRequestPayload,
  TripSlots,
} from '../../types'

const PREFERENCE_OPTIONS = [
  'Scenic Spot',
  'Photo',
  'Food',
  'Old Town',
  'Museums',
  'Beaches',
]

const DIETARY_OPTIONS = [
  'Less Spicy',
  'Vegetarian',
  'Vegan',
  'No Seafood',
  'Gluten-Free',
]

type StopDraft = {
  id: string
  city: string
  days: string
}

function makeStopId(): string {
  return `stop_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
}

function formatDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function defaultStartDate(): string {
  const d = new Date()
  d.setDate(d.getDate() + 7)
  return formatDate(d)
}

function defaultEndDate(): string {
  const d = new Date()
  d.setDate(d.getDate() + 9)
  return formatDate(d)
}

type Props = {
  activeUserId: string | null
  guestMemoryStrings: string[]
  importedSlots: TripSlots | null
  onRegisterCancel?: (cancelFn: (() => void) | null) => void
  onGenerationCompleted?: (
    itinerary: Itinerary,
    metrics?: AgentRunMetrics | null,
  ) => void
  onGenerationAborted?: () => void
  onGenerated: (
    itinerary: Itinerary,
    metrics?: AgentRunMetrics | null,
    openResultPage?: boolean,
  ) => void
  onResetProgress: () => void
  onProgressEvent: (ev: SseProgressEvent) => void
  onMetricsReceived: (metrics: AgentRunMetrics) => void
  onProgressFinished: (metrics?: AgentRunMetrics | null) => void
  onProgressError: (msg: string) => void
  onStatusText: (text: string) => void
  onQuotaChanged?: () => void
}

export default function MultiCityForm({
  activeUserId,
  guestMemoryStrings,
  importedSlots,
  onRegisterCancel,
  onGenerationCompleted,
  onGenerationAborted,
  onGenerated,
  onResetProgress,
  onProgressEvent,
  onMetricsReceived,
  onProgressFinished,
  onProgressError,
  onStatusText,
  onQuotaChanged,
}: Props) {
  const [origin, setOrigin] = useState('')
  const [stops, setStops] = useState<StopDraft[]>(() => [
    { id: makeStopId(), city: '', days: '' },
  ])
  const [returnToOrigin, setReturnToOrigin] = useState(true)
  const [intercityTransport, setIntercityTransport] =
    useState<IntercityTransportMode>('auto')
  const [startDate, setStartDate] = useState(defaultStartDate)
  const [endDate, setEndDate] = useState(defaultEndDate)
  const [travelers, setTravelers] = useState(2)
  const [budget, setBudget] = useState(1800)
  const [pace, setPace] = useState('relaxed')
  const [hotelLevel, setHotelLevel] = useState('Comfortable')
  const [preferences, setPreferences] = useState<string[]>([
    'Scenic Spot',
    'Food',
  ])
  const [dietaryPreferences, setDietaryPreferences] = useState<string[]>([])
  const [notes, setNotes] = useState('')
  const [engineMode, setEngineMode] = useState<'agent_sse' | 'workflow'>(
    'agent_sse',
  )
  const [isSubmittingForm, setIsSubmittingForm] = useState(false)

  const abortControllerRef = useRef<AbortController | null>(null)
  const stopRowRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const addButtonRef = useRef<HTMLButtonElement | null>(null)
  const rowAnimationsRef = useRef<Map<string, Animation>>(new Map())
  const pendingReflowRef = useRef<{
    prevTops: Map<string, number>
    addedId?: string
    addControlBottom?: number
  } | null>(null)

  useEffect(() => {
    if (!importedSlots) {
      return
    }
    if (importedSlots.origin) {
      setOrigin(importedSlots.origin)
    }
    if (importedSlots.destinations.length > 0) {
      setStops(
        importedSlots.destinations.map((d) => ({
          id: makeStopId(),
          city: d.city,
          days: d.days ? String(d.days) : '',
        })),
      )
    } else if (importedSlots.destination) {
      setStops([
        { id: makeStopId(), city: importedSlots.destination, days: '' },
      ])
    }
    setReturnToOrigin(importedSlots.return_to_origin)
    setIntercityTransport(importedSlots.intercity_transport)
    if (importedSlots.start_date) {
      setStartDate(importedSlots.start_date)
    }
    if (importedSlots.end_date) {
      setEndDate(importedSlots.end_date)
    }
    if (importedSlots.travelers) {
      setTravelers(importedSlots.travelers)
    }
    if (importedSlots.budget != null) {
      setBudget(importedSlots.budget)
    }
    if (importedSlots.pace) {
      setPace(importedSlots.pace)
    }
    if (importedSlots.hotel_level) {
      setHotelLevel(importedSlots.hotel_level)
    }
    if (importedSlots.preferences.length) {
      setPreferences(importedSlots.preferences)
    }
    if (importedSlots.dietary_preferences.length) {
      setDietaryPreferences(importedSlots.dietary_preferences)
    }
    if (importedSlots.special_notes) {
      setNotes(importedSlots.special_notes)
    }
  }, [importedSlots])

  const dayCount = useMemo(() => {
    const start = new Date(startDate)
    const end = new Date(endDate)
    const diff = end.getTime() - start.getTime()
    if (Number.isNaN(diff)) {
      return 0
    }
    return Math.max(Math.floor(diff / 86400000) + 1, 0)
  }, [startDate, endDate])

  const specifiedDaysSum = useMemo(
    () =>
      stops.reduce((sum, s) => {
        const parsed = parseInt(s.days, 10)
        return sum + (Number.isFinite(parsed) && parsed > 0 ? parsed : 0)
      }, 0),
    [stops],
  )

  const hasDaysMismatch = dayCount > 0 && specifiedDaysSum > dayCount
  const hasInvalidDates = dayCount <= 0

  function captureStopPositions(addedId?: string) {
    const prevTops = new Map<string, number>()
    for (const [id, el] of stopRowRefs.current.entries()) {
      if (el.isConnected) {
        prevTops.set(id, el.getBoundingClientRect().top)
      }
    }
    const addControlBottom = addButtonRef.current?.isConnected
      ? addButtonRef.current.getBoundingClientRect().bottom
      : undefined
    pendingReflowRef.current = { prevTops, addedId, addControlBottom }
  }

  function addStop() {
    const nextStop: StopDraft = { id: makeStopId(), city: '', days: '' }
    captureStopPositions(nextStop.id)
    setStops((prev) => [...prev, nextStop])
  }

  function removeStop(stopId: string) {
    if (stops.length <= 1) {
      return
    }
    captureStopPositions()
    setStops((prev) => prev.filter((item) => item.id !== stopId))
  }

  function moveStop(idx: number, direction: -1 | 1) {
    const target = idx + direction
    if (target < 0 || target >= stops.length) {
      return
    }
    captureStopPositions()
    setStops((prev) => {
      const copy = [...prev]
      const [item] = copy.splice(idx, 1)
      copy.splice(target, 0, item)
      return copy
    })
  }

  useLayoutEffect(() => {
    const pending = pendingReflowRef.current
    if (!pending) {
      return
    }
    pendingReflowRef.current = null

    const { durationMs, easing, reduced } = getListReflowTiming()
    const { prevTops, addedId, addControlBottom } = pending

    function trackRowAnimation(
      stopId: string,
      anim: Animation,
      resetOriginEl?: HTMLElement,
    ) {
      rowAnimationsRef.current.set(stopId, anim)
      const clear = () => {
        if (rowAnimationsRef.current.get(stopId) === anim) {
          rowAnimationsRef.current.delete(stopId)
        }
        if (resetOriginEl) {
          resetOriginEl.style.transformOrigin = ''
        }
      }
      anim.onfinish = clear
      anim.oncancel = clear
    }

    // Cancel running animations before reading settled layout rects
    for (const anim of rowAnimationsRef.current.values()) {
      anim.cancel()
    }
    rowAnimationsRef.current.clear()

    for (const stop of stops) {
      const el = stopRowRefs.current.get(stop.id)
      if (!el || typeof el.animate !== 'function') {
        continue
      }

      if (stop.id === addedId) {
        const lastRect = el.getBoundingClientRect()
        if (reduced) {
          trackRowAnimation(
            stop.id,
            el.animate([{ opacity: 0.72 }, { opacity: 1 }], {
              duration: durationMs,
              easing,
            }),
          )
        } else {
          const rawDropY =
            addControlBottom !== undefined
              ? addControlBottom - lastRect.top
              : -18
          const dropY = Math.max(-240, Math.min(240, rawDropY))
          el.style.transformOrigin = 'top right'
          trackRowAnimation(
            stop.id,
            el.animate(
              [
                {
                  opacity: 0,
                  transform: `translate3d(0, ${dropY}px, 0) scale(0.97)`,
                },
                {
                  opacity: 1,
                  transform: 'translate3d(0, 0, 0) scale(1)',
                },
              ],
              { duration: durationMs, easing },
            ),
            el,
          )
        }
        continue
      }

      if (reduced) {
        continue
      }

      const prevTop = prevTops.get(stop.id)
      if (prevTop === undefined) {
        continue
      }
      const deltaY = prevTop - el.getBoundingClientRect().top
      if (Math.abs(deltaY) < 0.5) {
        continue
      }

      trackRowAnimation(
        stop.id,
        el.animate(
          [
            { transform: `translate3d(0, ${deltaY}px, 0)` },
            { transform: 'translate3d(0, 0, 0)' },
          ],
          { duration: durationMs, easing },
        ),
      )
    }
  }, [stops])

  async function handleFormSubmit() {
    const cleanedStops: DestinationStop[] = stops
      .map((s) => {
        const city = s.city.trim()
        const parsedDays = parseInt(s.days, 10)
        return {
          city,
          days:
            Number.isFinite(parsedDays) && parsedDays > 0 ? parsedDays : null,
        }
      })
      .filter((s) => s.city.length > 0)

    if (cleanedStops.length === 0) {
      toast.warning('Please enter at least one destination city.')
      return
    }
    if (hasInvalidDates) {
      toast.warning('End date must be on or after start date.')
      return
    }
    if (hasDaysMismatch) {
      toast.warning(
        `Per-city days (${specifiedDaysSum}) exceed total trip duration (${dayCount} days).`,
      )
      return
    }

    const payload: TripRequestPayload = {
      origin: origin.trim() || null,
      destination: cleanedStops.map((s) => s.city).join(' → '),
      destinations: cleanedStops,
      return_to_origin: origin.trim() ? returnToOrigin : false,
      intercity_transport: intercityTransport,
      start_date: startDate,
      end_date: endDate,
      travelers: Math.max(travelers, 1),
      budget: Math.max(budget, 0),
      preferences,
      pace,
      dietary_preferences: dietaryPreferences,
      hotel_level: hotelLevel,
      special_notes: notes.trim() || null,
      user_id: activeUserId,
      guest_memories: activeUserId ? [] : guestMemoryStrings,
    }

    setIsSubmittingForm(true)
    onResetProgress()

    const controller = new AbortController()
    abortControllerRef.current = controller
    onRegisterCancel?.(() => controller.abort())

    try {
      if (engineMode === 'agent_sse') {
        onStatusText('Streaming 5-Tool AI Agent + Critic via SSE...')
        let streamedMetrics: AgentRunMetrics | null = null
        const itinerary = await streamTripWithAgent(
          payload,
          {
            onProgress: onProgressEvent,
            onMetrics: (m) => {
              streamedMetrics = m
              onMetricsReceived(m)
            },
          },
          controller.signal,
        )
        onProgressFinished(streamedMetrics)
        toast.success('AI Agent itinerary generated!')
        if (onGenerationCompleted) {
          onGenerationCompleted(itinerary, streamedMetrics)
        } else {
          onGenerated(itinerary, streamedMetrics, true)
        }
      } else {
        onStatusText('Running Quick Workflow (/trip/generate)...')
        const itinerary = await generateTrip(payload)
        onStatusText('Completed via /trip/generate')
        toast.success('Itinerary generated! Switching to Result Page.')
        onGenerated(itinerary, null, true)
      }
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        onProgressError('Generation stopped by user.')
        onGenerationAborted?.()
        toast.info('Trip generation stopped.')
        return
      }

      console.error(error)
      const msg = extractApiErrorMessage(
        error,
        'Itinerary generation failed. Check backend connection.',
      )
      onProgressError(msg)
      toast.error(msg)
    } finally {
      abortControllerRef.current = null
      onRegisterCancel?.(null)
      setIsSubmittingForm(false)
      onQuotaChanged?.()
    }
  }

  return (
    <div className="space-y-5">
      <Card className="border-[var(--miro-hairline)]">
        <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="rounded-full bg-[var(--miro-surface-yellow)] px-3 py-1 text-xs font-semibold text-[var(--miro-yellow-dark)]">
                Step 1
              </span>
              <span>Worldwide Route, Stops &amp; Dates</span>
            </div>
            <span className="text-xs font-normal text-[var(--miro-slate)]">
              Single-city or ordered multi-city stops
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5 pt-5">
          {/* Origin, Mode, Return */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1.5 text-[var(--miro-ink)]">
                Departure Origin (optional)
              </label>
              <Input
                value={origin}
                placeholder="e.g., Warsaw (blank for destination-only)"
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setOrigin(e.target.value)
                }
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5 text-[var(--miro-ink)]">
                Inter-City Transport
              </label>
              <Select
                value={intercityTransport}
                onValueChange={(v) =>
                  setIntercityTransport(v as IntercityTransportMode)
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Auto (Best Route)</SelectItem>
                  <SelectItem value="flight">Flight</SelectItem>
                  <SelectItem value="train">Train / Rail</SelectItem>
                  <SelectItem value="car">Car / Road Trip</SelectItem>
                  <SelectItem value="vessel">Ferry / Cruise</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end pb-2.5">
              <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                <Checkbox
                  checked={returnToOrigin}
                  disabled={!origin.trim()}
                  onCheckedChange={(checked) =>
                    setReturnToOrigin(Boolean(checked))
                  }
                />
                <span
                  className={
                    !origin.trim()
                      ? 'text-[var(--miro-muted)]'
                      : 'text-[var(--miro-ink)]'
                  }
                >
                  Return to origin at end (Round-trip)
                </span>
              </label>
            </div>
          </div>

          {/* Ordered Destination Stops */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-[var(--miro-ink)]">
                Destination Stops (Ordered)
              </label>
              <Button
                ref={addButtonRef}
                type="button"
                variant="outline"
                size="sm"
                onClick={addStop}
              >
                + Add City Stop
              </Button>
            </div>

            <div className="space-y-2.5">
              {stops.map((stop, idx) => (
                <div
                  key={stop.id}
                  ref={(el) => {
                    if (el) {
                      stopRowRefs.current.set(stop.id, el)
                    } else {
                      stopRowRefs.current.delete(stop.id)
                    }
                  }}
                  data-stop-id={stop.id}
                  className="grid grid-cols-1 md:grid-cols-[1fr_140px_auto] gap-2.5 items-center"
                >
                  <Input
                    value={stop.city}
                    placeholder={`Stop ${idx + 1} city (e.g., Miami, Tokyo, Krakow)`}
                    onChange={(e) =>
                      setStops((prev) =>
                        prev.map((item) =>
                          item.id === stop.id
                            ? { ...item, city: e.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                  <Input
                    type="number"
                    min={1}
                    max={30}
                    value={stop.days}
                    placeholder="Days (auto)"
                    onChange={(e) =>
                      setStops((prev) =>
                        prev.map((item) =>
                          item.id === stop.id
                            ? { ...item, days: e.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                  <div className="flex items-center gap-1.5">
                    {stops.length > 1 && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={idx === 0}
                          title="Move stop up"
                          onClick={() => moveStop(idx, -1)}
                        >
                          ↑
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={idx === stops.length - 1}
                          title="Move stop down"
                          onClick={() => moveStop(idx, 1)}
                        >
                          ↓
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => removeStop(stop.id)}
                        >
                          Remove
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Dates, Travelers, Duration */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1.5 text-[var(--miro-ink)]">
                Start Date
              </label>
              <Input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5 text-[var(--miro-ink)]">
                End Date
              </label>
              <Input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5 text-[var(--miro-ink)]">
                Travelers
              </label>
              <Input
                type="number"
                min={1}
                max={20}
                value={travelers}
                onChange={(e) =>
                  setTravelers(Math.max(1, Number(e.target.value) || 1))
                }
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5 text-[var(--miro-ink)]">
                Duration
              </label>
              <div
                className={`flex items-center justify-center h-11 px-3 rounded-lg text-sm font-semibold border ${
                  hasInvalidDates || hasDaysMismatch
                    ? 'bg-[var(--miro-surface-yellow)] border-[var(--miro-yellow-deep)]/40 text-[var(--miro-yellow-dark)]'
                    : 'bg-[var(--miro-surface)] border-[var(--miro-hairline)] text-[var(--miro-ink)]'
                }`}
              >
                {hasInvalidDates
                  ? 'Invalid dates'
                  : `${dayCount} days${
                      specifiedDaysSum > 0
                        ? ` (${specifiedDaysSum} assigned)`
                        : ''
                    }`}
              </div>
            </div>
          </div>

          {hasDaysMismatch && (
            <div className="rounded-lg border border-[var(--miro-yellow-deep)]/40 bg-[var(--miro-surface-yellow)] px-3.5 py-2.5 text-xs font-medium text-[var(--miro-yellow-dark)]">
              Assigned stop days ({specifiedDaysSum}) exceed total trip duration
              ({dayCount} days). Extend your end date or reduce stop days.
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border-[var(--miro-hairline)]">
        <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
          <CardTitle className="flex items-center gap-2.5">
            <span className="rounded-full bg-[var(--miro-teal-light)] px-3 py-1 text-xs font-semibold text-[var(--miro-moss-dark)]">
              Step 2
            </span>
            <span>Preferences &amp; Budget</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5 pt-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1.5 text-[var(--miro-ink)]">
                Pace Preference
              </label>
              <Select value={pace} onValueChange={setPace}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="relaxed">Relaxed</SelectItem>
                  <SelectItem value="moderate">Moderate</SelectItem>
                  <SelectItem value="compact">Compact</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5 text-[var(--miro-ink)]">
                Accommodation
              </label>
              <Select value={hotelLevel} onValueChange={setHotelLevel}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Economy">Economy</SelectItem>
                  <SelectItem value="Comfortable">Comfortable</SelectItem>
                  <SelectItem value="Premium">Premium</SelectItem>
                  <SelectItem value="Luxury">Luxury</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5 text-[var(--miro-ink)]">
                Total Group Budget (USD)
              </label>
              <Input
                type="number"
                min={0}
                value={budget}
                onChange={(e) =>
                  setBudget(Math.max(0, Number(e.target.value) || 0))
                }
              />
              {travelers > 1 && budget > 0 && (
                <div className="mt-1.5 text-xs text-[var(--miro-slate)]">
                  ~${Math.round(budget / travelers).toLocaleString()} per person
                </div>
              )}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium mb-2.5 text-[var(--miro-ink)]">
              Travel Preferences
            </label>
            <div className="flex flex-wrap gap-2.5">
              {PREFERENCE_OPTIONS.map((option) => {
                const checked = preferences.includes(option)
                return (
                  <label
                    key={option}
                    className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium cursor-pointer transition ${
                      checked
                        ? 'border-[var(--miro-primary)] bg-[var(--miro-primary)] text-[var(--miro-on-primary)]'
                        : 'border-[var(--miro-hairline)] bg-[var(--miro-canvas)] text-[var(--miro-steel)] hover:bg-[var(--miro-surface)]'
                    }`}
                  >
                    <Checkbox
                      className="sr-only"
                      checked={checked}
                      onCheckedChange={(isChecked) => {
                        if (isChecked) {
                          setPreferences((prev) => [...prev, option])
                        } else {
                          setPreferences((prev) =>
                            prev.filter((p) => p !== option),
                          )
                        }
                      }}
                    />
                    <span>{option}</span>
                  </label>
                )
              })}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium mb-2.5 text-[var(--miro-ink)]">
              Dietary Preferences
            </label>
            <div className="flex flex-wrap gap-2.5">
              {DIETARY_OPTIONS.map((option) => {
                const checked = dietaryPreferences.includes(option)
                return (
                  <label
                    key={option}
                    className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium cursor-pointer transition ${
                      checked
                        ? 'border-[var(--miro-blue)] bg-[var(--miro-surface-featured)] text-[var(--miro-blue)]'
                        : 'border-[var(--miro-hairline)] bg-[var(--miro-canvas)] text-[var(--miro-steel)] hover:bg-[var(--miro-surface)]'
                    }`}
                  >
                    <Checkbox
                      className="sr-only"
                      checked={checked}
                      onCheckedChange={(isChecked) => {
                        if (isChecked) {
                          setDietaryPreferences((prev) => [...prev, option])
                        } else {
                          setDietaryPreferences((prev) =>
                            prev.filter((p) => p !== option),
                          )
                        }
                      }}
                    />
                    <span>{option}</span>
                  </label>
                )
              })}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-[var(--miro-hairline)]">
        <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
          <CardTitle className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="rounded-full bg-[var(--miro-surface-featured)] px-3 py-1 text-xs font-semibold text-[var(--miro-blue)]">
                Step 3
              </span>
              <span>Additional Requirements &amp; Engine</span>
            </div>
            <div className="w-72">
              <Select
                value={engineMode}
                onValueChange={(v) =>
                  setEngineMode(v as 'agent_sse' | 'workflow')
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="agent_sse">
                    🤖 AI Agent (5 Tools + Critic · SSE)
                  </SelectItem>
                  <SelectItem value="workflow">
                    ⚡ Quick Workflow (/trip/generate)
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 pt-5">
          <Textarea
            rows={3}
            value={notes}
            placeholder="Optional: special requests, jet-lag pacing, sunset viewpoints, accessibility needs..."
            onChange={(e) => setNotes(e.target.value)}
          />
          <div className="flex gap-2.5">
            <Button
              type="button"
              className="flex-1"
              disabled={isSubmittingForm || hasInvalidDates || hasDaysMismatch}
              onClick={handleFormSubmit}
            >
              {isSubmittingForm
                ? 'Generating Itinerary...'
                : engineMode === 'agent_sse'
                  ? 'Start Planning with AI Agent'
                  : 'Start Planning (Quick Workflow)'}
            </Button>
            {isSubmittingForm && engineMode === 'agent_sse' && (
              <Button
                type="button"
                variant="outline"
                onClick={() => abortControllerRef.current?.abort()}
              >
                Stop
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
