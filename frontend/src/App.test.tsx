// @vitest-environment jsdom
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import * as api from './services/api'
import type { Itinerary } from './types'
import App from './App'

const GENERATED_ITINERARY: Itinerary = {
  trip_id: 'trip-e2e-1',
  destination: 'Lisbon, Portugal',
  origin: 'Ostrava',
  destinations: ['Lisbon'],
  summary: 'Sun-drenched 4-day getaway to Lisbon.',
  intercity_legs: [],
  days: [
    {
      day_index: 1,
      date: '2027-05-10',
      city: 'Lisbon',
      theme: 'Alfama & Tram 28',
      spots: [],
      meals: [],
      transport: [],
      notes: [],
    },
  ],
  estimated_budget: 1400,
  budget_breakdown: {
    transport: 400,
    hotel: 550,
    meals: 300,
    tickets: 100,
    other: 50,
    total: 1400,
  },
  tips: [],
  packing_tips: [],
  source_notes: [],
}

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  sessionStorage.clear()
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('App Miro-aligned AI landing -> in-page dialogue -> single-line generating progress -> auto-jump to Trip Board', () => {
  it('keeps dialogue inside the landing page, reveals suggestions only on input click, cycles single-line steps, and jumps to Trip Board automatically', async () => {
    vi.spyOn(api, 'fetchWeatherForecast').mockResolvedValue({
      city: 'Lisbon',
      days: [],
    })

    let resolveStream!: (
      val: Awaited<ReturnType<typeof api.streamChatWithAgent>>,
    ) => void
    let capturedHandlers: api.StreamHandlers<
      Awaited<ReturnType<typeof api.streamChatWithAgent>>
    > | null = null

    vi.spyOn(api, 'streamChatWithAgent').mockImplementation(
      (_payload, handlers) => {
        capturedHandlers = handlers
        return new Promise((resolve) => {
          resolveStream = resolve
        })
      },
    )

    const { container } = render(<App />)

    // 1. Initial landing screen: only Search with AI, no header/footer, suggestions hidden
    expect(screen.getByRole('heading', { name: 'Search with AI' })).toBeTruthy()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.queryByText(/Visual Multi-City Trip Workspace/i)).toBeNull()
    expect(
      screen.queryByText(
        'Trip to Lisbon, May 10–14, 2 people, budget $1800 — watch the sunrise & enjoy sunny coastal views',
      ),
    ).toBeNull()

    // 2. Click input -> suggestions appear -> click compact send button -> dialogue opens right inside the landing page
    const input = screen.getByPlaceholderText(/Lisbon, May 10–14, 2 people/i)
    fireEvent.click(input)
    fireEvent.click(
      screen.getByRole('button', { name: /Send prompt:.*Lisbon/i }),
    )

    await waitFor(() => {
      expect(capturedHandlers).not.toBeNull()
    })

    // Still on the exact same Search with AI landing view (no window switch, no AppHeader nav)
    expect(screen.getByRole('heading', { name: 'Search with AI' })).toBeTruthy()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.queryByText('Conversational Trip Canvas')).toBeNull()
    expect(screen.getByPlaceholderText(/Reply to AI/i)).toBeTruthy()

    // 3. Intake event stays in the landing dialogue (not generating yet)
    act(() => {
      capturedHandlers?.onProgress?.({
        stage: 'intake',
        message: 'Understanding your travel request...',
      })
    })
    expect(screen.queryByRole('progressbar')).toBeNull()

    // 4. Generation stage starts -> switches to dedicated GeneratingView with progress bar + single-line step
    act(() => {
      capturedHandlers?.onProgress?.({
        stage: 'agent_start',
        message: 'Starting AI travel planner for Lisbon (4 days)...',
      })
      capturedHandlers?.onProgress?.({
        stage: 'tool_start',
        tool: 'fetch_weather_forecast',
        message: 'Checking live weather forecast (Lisbon)...',
      })
    })

    expect(
      await screen.findByRole('progressbar', {
        name: 'Itinerary generation progress',
      }),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
    expect(container.querySelectorAll('[data-sse-step-id]')).toHaveLength(1)

    // 5. Switch to fake timers before resolving stream so single-line step cycling + auto-jump run cleanly
    vi.useFakeTimers()

    await act(async () => {
      resolveStream({
        session_id: 'sess-e2e-1',
        status: 'itinerary_ready',
        assistant_message: 'Your 4-day Lisbon itinerary is ready!',
        missing_mandatory: [],
        awaiting_optional_preferences: false,
        extracted_slots: {
          origin: 'Ostrava',
          destination: 'Lisbon, Portugal',
          destinations: [{ city: 'Lisbon', days: 4 }],
          return_to_origin: true,
          intercity_transport: 'flight',
          start_date: '2027-05-10',
          end_date: '2027-05-13',
          preferences: [],
          dietary_preferences: [],
        },
        itinerary: GENERATED_ITINERARY,
        history: [
          {
            role: 'user',
            content:
              'Trip to Lisbon, May 10–14, 2 people, budget $1800 — watch the sunrise & enjoy sunny coastal views',
            created_at: '2026-12-06T10:00:00Z',
          },
          {
            role: 'assistant',
            content: 'Your 4-day Lisbon itinerary is ready!',
            created_at: '2026-12-06T10:00:10Z',
          },
        ],
      })
      await Promise.resolve()
    })

    // Advance timers step-by-step so each single-line step cycles and auto-jump triggers
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        vi.advanceTimersByTime(300)
        await Promise.resolve()
      })
    }
    await act(async () => {
      vi.advanceTimersByTime(700)
      await Promise.resolve()
    })

    vi.useRealTimers()

    // 6. Automatically jumped to Trip Board (Result page)
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(
      await screen.findByText(
        /Ostrava → Lisbon, Portugal/i,
        {},
        { timeout: 5000 },
      ),
    ).toBeTruthy()
    expect(screen.getAllByText(/Alfama & Tram 28/i).length).toBeGreaterThan(0)

    // 7. Clicking "Plan new trip" must stay on a clean landing page without restoring the old chat session
    const getChatSpy = vi.spyOn(api, 'getChatSession').mockResolvedValue({
      session_id: 'sess-e2e-1',
      status: 'itinerary_ready',
      assistant_message: 'Your 4-day Lisbon itinerary is ready!',
      missing_mandatory: [],
      awaiting_optional_preferences: false,
      extracted_slots: {
        origin: 'Ostrava',
        destination: 'Lisbon, Portugal',
        destinations: [{ city: 'Lisbon', days: 4 }],
        return_to_origin: true,
        intercity_transport: 'flight',
        start_date: '2027-05-10',
        end_date: '2027-05-13',
        preferences: [],
        dietary_preferences: [],
      },
      itinerary: GENERATED_ITINERARY,
      history: [
        {
          role: 'user',
          content:
            'Trip to Lisbon, May 10–14, 2 people, budget $1800 — watch the sunrise & enjoy sunny coastal views',
          created_at: '2026-12-06T10:00:00Z',
        },
        {
          role: 'assistant',
          content: 'Your 4-day Lisbon itinerary is ready!',
          created_at: '2026-12-06T10:00:10Z',
        },
      ],
    })

    const planNewButtons = screen.getAllByRole('button', {
      name: 'Plan new trip',
    })
    fireEvent.click(planNewButtons[0])

    expect(screen.getByRole('heading', { name: 'Search with AI' })).toBeTruthy()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(getChatSpy).not.toHaveBeenCalled()
    expect(
      screen.queryByText('Your 4-day Lisbon itinerary is ready!'),
    ).toBeNull()
    expect(
      screen.queryByRole('button', { name: /Open Trip Board/i }),
    ).toBeNull()
    expect(sessionStorage.getItem('ai_travel_chat_session_id')).toBeNull()
  }, 15000)

  it('stays on clean home page when clicking Plan new trip with an async external router', async () => {
    sessionStorage.setItem('ai_travel_chat_session_id', 'sess-stale-1')
    vi.spyOn(api, 'getTripDetail').mockResolvedValue({
      trip_id: 'trip-e2e-1',
      user_id: null,
      itinerary: GENERATED_ITINERARY,
      created_at: null,
      updated_at: null,
    })
    vi.spyOn(api, 'fetchWeatherForecast').mockResolvedValue({
      city: 'Lisbon',
      days: [],
    })
    const getChatSpy = vi.spyOn(api, 'getChatSession')

    function Harness() {
      const [route, setRoute] = useState<{
        view: 'home' | 'result' | 'history' | 'memory'
        tripId: string | null
      }>({ view: 'result', tripId: 'trip-e2e-1' })

      return (
        <App
          initialView={route.view}
          initialTripId={route.tripId}
          onRouteChange={(nextView, nextTripId) => {
            window.setTimeout(() => {
              setRoute({ view: nextView, tripId: nextTripId ?? null })
            }, 15)
          }}
        />
      )
    }

    render(<Harness />)

    expect(
      await screen.findByText(
        /Ostrava → Lisbon, Portugal/i,
        {},
        { timeout: 5000 },
      ),
    ).toBeTruthy()
    const planNewButtons = screen.getAllByRole('button', {
      name: 'Plan new trip',
    })
    fireEvent.click(planNewButtons[0])

    expect(screen.getByRole('heading', { name: 'Search with AI' })).toBeTruthy()
    await new Promise((resolve) => setTimeout(resolve, 40))

    expect(screen.getByRole('heading', { name: 'Search with AI' })).toBeTruthy()
    expect(screen.queryByText(/Ostrava → Lisbon, Portugal/i)).toBeNull()
    expect(getChatSpy).not.toHaveBeenCalled()
    expect(sessionStorage.getItem('ai_travel_chat_session_id')).toBeNull()
  }, 15000)
})
