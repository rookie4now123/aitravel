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
import Home from './Home'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const LISBON_TIP =
  'Trip to Lisbon, May 10–14, 2 people, budget $1800 — watch the sunrise & enjoy sunny coastal views'
const PRAGUE_TIP =
  'Weekend in Prague, Jun 12–14, 3 people, budget $1200 — relaxed pace, riverside sunset & cozy cafés'
const ATHENS_TIP =
  'Holiday in Athens, Jul 5–11, 4 people, budget $4200 — chase the sunshine, Acropolis sunset & local street food'

describe('Home Miro-aligned AI Landing & In-Page Dialogue', () => {
  it('hides suggestions until the user clicks/focuses the text input field', () => {
    const { container } = render(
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

    expect(screen.getByRole('heading', { name: 'Search with AI' })).toBeTruthy()
    const input = screen.getByPlaceholderText(
      /Lisbon, May 10–14, 2 people/i,
    )

    // Top bar and search form must share the same max-w-[920px] container
    expect(container.querySelector('.max-w-\\[680px\\]')).toBeNull()
    const searchForm = input.closest('form')
    const sharedRail = searchForm?.closest('.max-w-\\[920px\\]')
    const brandText = screen.getByText('ai.travel')
    expect(sharedRail).toBeTruthy()
    expect(sharedRail?.contains(brandText)).toBe(true)

    // Suggestions must NOT be rendered before clicking/focusing the text input
    expect(screen.queryByText(LISBON_TIP)).toBeNull()
    expect(screen.queryByText(PRAGUE_TIP)).toBeNull()
    expect(screen.queryByText(ATHENS_TIP)).toBeNull()

    // Clicking/focusing the text input reveals the guidance header and 3 suggestions
    fireEvent.focus(input)
    fireEvent.click(input)
    expect(screen.getByText('Required')).toBeTruthy()
    expect(screen.getByText('Destination')).toBeTruthy()
    expect(screen.getByText('Exact dates')).toBeTruthy()
    expect(screen.getByText('Travelers')).toBeTruthy()
    expect(screen.getByText('Budget')).toBeTruthy()
    expect(screen.getByText('Optional')).toBeTruthy()
    expect(screen.getByText(/seeing the sunrise/i)).toBeTruthy()
    expect(screen.getByText(/chasing sunshine/i)).toBeTruthy()
    expect(screen.getByText(LISBON_TIP)).toBeTruthy()
    expect(screen.getByText(PRAGUE_TIP)).toBeTruthy()
    expect(screen.getByText(ATHENS_TIP)).toBeTruthy()

    // Clicking outside closes the suggestions again
    fireEvent.pointerDown(document.body)
    expect(screen.queryByText(LISBON_TIP)).toBeNull()
    expect(screen.queryByText('Required')).toBeNull()
  })

  it('runs the AI dialogue directly in the landing page without switching to the old workspace page', async () => {
    const streamSpy = vi.spyOn(api, 'streamChatWithAgent').mockResolvedValue({
      session_id: 'sess-home-1',
      status: 'needs_clarification',
      assistant_message: 'What dates would you like to travel?',
      missing_mandatory: ['dates'],
      awaiting_optional_preferences: false,
      extracted_slots: {
        origin: 'Ostrava',
        destination: 'Lisbon',
        destinations: [],
        return_to_origin: true,
        intercity_transport: 'auto',
        preferences: [],
        dietary_preferences: [],
      },
      history: [
        {
          role: 'user',
          content: `From Ostrava: ${LISBON_TIP}`,
          created_at: '2026-12-06T10:00:00Z',
        },
        {
          role: 'assistant',
          content: 'What dates would you like to travel?',
          created_at: '2026-12-06T10:00:02Z',
        },
      ],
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

    fireEvent.click(screen.getByRole('button', { name: /From: Anywhere/i }))
    fireEvent.click(screen.getByRole('option', { name: 'Ostrava' }))

    const input = screen.getByPlaceholderText(
      /Lisbon, May 10–14, 2 people/i,
    )
    fireEvent.click(input)
    fireEvent.click(
      screen.getByRole('button', { name: /Send prompt:.*Lisbon/i }),
    )

    await waitFor(() => {
      expect(streamSpy).toHaveBeenCalledTimes(1)
      expect(streamSpy.mock.calls[0]?.[0].message).toBe(
        `From Ostrava: ${LISBON_TIP}`,
      )
      expect(
        screen.getByText('What dates would you like to travel?'),
      ).toBeTruthy()
    })

    // Dialogue stays right on the same Search with AI view (no switch to another window)
    expect(screen.getByRole('heading', { name: 'Search with AI' })).toBeTruthy()
    expect(screen.queryByText('Conversational Trip Canvas')).toBeNull()
    expect(screen.queryByRole('tab', { name: /Multi-City Form/i })).toBeNull()
    expect(screen.getByText('✓ Origin: Ostrava')).toBeTruthy()
    expect(screen.getByText('Missing: dates')).toBeTruthy()
    expect(screen.getByPlaceholderText(/Reply to AI/i)).toBeTruthy()

    // Clicking New Trip clears the dialogue while keeping the Search with AI view
    fireEvent.click(screen.getByRole('button', { name: /New Trip/i }))
    expect(screen.getByRole('heading', { name: 'Search with AI' })).toBeTruthy()
    expect(
      screen.queryByText('What dates would you like to travel?'),
    ).toBeNull()
  })
})
