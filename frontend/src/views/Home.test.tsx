// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import * as api from '../services/api'
import type { Itinerary } from '../types'
import Home from './Home'

const DEMO_ITINERARY: Itinerary = {
  trip_id: 'demo_krakow_winter',
  destination: 'Krakow',
  origin: null,
  destinations: ['Krakow'],
  summary: 'Cozy 3-day winter weekend in Krakow.',
  intercity_legs: [],
  days: [
    {
      day_index: 1,
      date: '2026-12-11',
      city: 'Krakow',
      theme: 'Old Town Arrival',
      spots: [],
      meals: [],
      transport: [],
      notes: [],
    },
  ],
  estimated_budget: 790,
  budget_breakdown: {
    transport: 10,
    hotel: 495,
    meals: 235,
    tickets: 50,
    other: 0,
    total: 790,
  },
  tips: [],
  packing_tips: [],
  source_notes: ['[Instant Demo] Pre-cached showcase itinerary'],
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Home Instant Demos & Quota Status', () => {
  it('renders instant demo showcase cards, quota badge, and opens demo itinerary on click', async () => {
    vi.spyOn(api, 'listDemoTrips').mockResolvedValue({
      total: 1,
      items: [
        {
          demo_id: 'demo_krakow_winter',
          title: 'Krakow Winter Weekend',
          subtitle: '3-Day Snow-Adapted Old Town & Cuisine',
          route: 'Krakow',
          mode: 'local',
          days: 3,
          travelers: 2,
          estimated_budget: 790,
          tags: ['Weather-Adapted', 'Hybrid RAG'],
        },
      ],
    })
    vi.spyOn(api, 'getQuotaStatus').mockResolvedValue({
      quota_enabled: true,
      daily_free_plans_limit: 3,
      plans_used_today: 1,
      plans_remaining_today: 2,
      hourly_chat_limit: 15,
      chat_used_this_hour: 2,
      chat_remaining_this_hour: 13,
      global_kill_switch_active: false,
      global_daily_tokens_used: 1200,
      global_daily_tokens_limit: 200000,
      global_daily_cost_usd: 0.001,
      global_daily_cost_limit_usd: 0.5,
      reset_at_utc: '2026-12-06T00:00:00+00:00',
    })
    const getDemoSpy = vi
      .spyOn(api, 'getDemoItinerary')
      .mockResolvedValue(DEMO_ITINERARY)

    const onGenerated = vi.fn()

    render(
      <Home
        activeUserId={null}
        guestMemories={[]}
        chatSessionId={null}
        latestItinerary={null}
        onChatSessionChange={vi.fn()}
        onGenerated={onGenerated}
        onOpenResult={vi.fn()}
      />,
    )

    await waitFor(() => {
      expect(screen.getByText('Krakow Winter Weekend')).toBeTruthy()
      expect(screen.getByText('2/3 free plans left today')).toBeTruthy()
    })

    fireEvent.click(
      screen.getByRole('button', { name: /Krakow Winter Weekend/i }),
    )

    await waitFor(() => {
      expect(getDemoSpy).toHaveBeenCalledWith('demo_krakow_winter')
      expect(onGenerated).toHaveBeenCalledWith(DEMO_ITINERARY, null, true)
    })
  })

  it('displays quota exhaustion banner when global kill switch is active', async () => {
    vi.spyOn(api, 'listDemoTrips').mockResolvedValue({ total: 0, items: [] })
    vi.spyOn(api, 'getQuotaStatus').mockResolvedValue({
      quota_enabled: true,
      daily_free_plans_limit: 3,
      plans_used_today: 0,
      plans_remaining_today: 3,
      hourly_chat_limit: 15,
      chat_used_this_hour: 0,
      chat_remaining_this_hour: 15,
      global_kill_switch_active: true,
      global_daily_tokens_used: 200000,
      global_daily_tokens_limit: 200000,
      global_daily_cost_usd: 0.5,
      global_daily_cost_limit_usd: 0.5,
      reset_at_utc: '2026-12-06T00:00:00+00:00',
    })

    render(
      <Home
        activeUserId={null}
        guestMemories={[]}
        chatSessionId={null}
        latestItinerary={null}
        onChatSessionChange={vi.fn()}
        onGenerated={vi.fn()}
        onOpenResult={vi.fn()}
      />,
    )

    await waitFor(() => {
      expect(
        screen.getByText(/Daily global budget reached · Demos free/i),
      ).toBeTruthy()
      expect(
        screen.getByText(/Today's global AI token budget has been reached/i),
      ).toBeTruthy()
    })
  })

  it('displays total daily usage limit message when 100-request cap is hit', async () => {
    vi.spyOn(api, 'listDemoTrips').mockResolvedValue({ total: 0, items: [] })
    vi.spyOn(api, 'getQuotaStatus').mockResolvedValue({
      quota_enabled: true,
      daily_free_plans_limit: 3,
      plans_used_today: 1,
      plans_remaining_today: 2,
      hourly_chat_limit: 15,
      chat_used_this_hour: 1,
      chat_remaining_this_hour: 14,
      global_kill_switch_active: true,
      global_daily_limit_reason: 'daily_usage_limit',
      global_daily_requests_used: 100,
      global_daily_requests_limit: 100,
      global_daily_requests_remaining: 0,
      global_daily_tokens_used: 50000,
      global_daily_tokens_limit: 200000,
      global_daily_cost_usd: 0.05,
      global_daily_cost_limit_usd: 0.5,
      reset_at_utc: '2026-12-06T00:00:00+00:00',
    })

    render(
      <Home
        activeUserId={null}
        guestMemories={[]}
        chatSessionId={null}
        latestItinerary={null}
        onChatSessionChange={vi.fn()}
        onGenerated={vi.fn()}
        onOpenResult={vi.fn()}
      />,
    )

    await waitFor(() => {
      expect(
        screen.getByText(/Hit total daily limit for today · Demos free/i),
      ).toBeTruthy()
      expect(
        screen.getByText(/Hit total daily limit for today \(100 uses\)/i),
      ).toBeTruthy()
    })
  })
})
