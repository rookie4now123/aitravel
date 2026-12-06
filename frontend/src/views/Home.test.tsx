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

describe('Home Miro-aligned AI Landing & In-Page Dialogue', () => {
  it('hides suggestions until the user clicks/focuses the text input field', () => {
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

    expect(
      screen.getByRole('heading', { name: 'Search with AI' }),
    ).toBeTruthy()
    const input = screen.getByPlaceholderText(/Tell us what you’re looking for/i)

    // Suggestions must NOT be rendered before clicking/focusing the text input
    expect(screen.queryByText('Flights to Lisbon in May')).toBeNull()
    expect(screen.queryByText('Weekend in Prague for 2 people')).toBeNull()
    expect(screen.queryByText('Holiday in Athens for a week')).toBeNull()

    // Clicking/focusing the text input reveals the 3 suggestions
    fireEvent.focus(input)
    fireEvent.click(input)
    expect(screen.getByText('Flights to Lisbon in May')).toBeTruthy()
    expect(screen.getByText('Weekend in Prague for 2 people')).toBeTruthy()
    expect(screen.getByText('Holiday in Athens for a week')).toBeTruthy()

    // Clicking outside closes the suggestions again
    fireEvent.pointerDown(document.body)
    expect(screen.queryByText('Flights to Lisbon in May')).toBeNull()
  })

  it('runs the AI dialogue directly in the landing page without switching to the old workspace page', async () => {
    const streamSpy = vi
      .spyOn(api, 'streamChatWithAgent')
      .mockResolvedValue({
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
            content: 'From Ostrava: Flights to Lisbon in May',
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

    const input = screen.getByPlaceholderText(/Tell us what you’re looking for/i)
    fireEvent.click(input)
    fireEvent.click(screen.getByText('Flights to Lisbon in May'))

    await waitFor(() => {
      expect(streamSpy).toHaveBeenCalledTimes(1)
      expect(
        screen.getByText('What dates would you like to travel?'),
      ).toBeTruthy()
    })

    // Dialogue stays right on the same Search with AI view (no switch to another window)
    expect(
      screen.getByRole('heading', { name: 'Search with AI' }),
    ).toBeTruthy()
    expect(screen.queryByText('Conversational Trip Canvas')).toBeNull()
    expect(screen.queryByRole('tab', { name: /Multi-City Form/i })).toBeNull()
    expect(screen.getByText('✓ Origin: Ostrava')).toBeTruthy()
    expect(screen.getByText('Missing: dates')).toBeTruthy()
    expect(screen.getByPlaceholderText(/Reply to AI/i)).toBeTruthy()

    // Clicking New Trip clears the dialogue while keeping the Search with AI view
    fireEvent.click(screen.getByRole('button', { name: /New Trip/i }))
    expect(
      screen.getByRole('heading', { name: 'Search with AI' }),
    ).toBeTruthy()
    expect(screen.queryByText('What dates would you like to travel?')).toBeNull()
  })
})
