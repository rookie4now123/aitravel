// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import i18n from '../../i18n'
import LandingPromptBox from './LandingPromptBox'

const LISBON_TIP =
  'Trip to Lisbon, May 10–14, 2 people, budget $1800 — watch the sunrise & enjoy sunny coastal views'
const PRAGUE_TIP =
  'Weekend in Prague, Jun 12–14, 3 people, budget $1200 — relaxed pace, riverside sunset & cozy cafés'
const ATHENS_TIP =
  'Holiday in Athens, Jul 5–11, 4 people, budget $4200 — chase the sunshine, Acropolis sunset & local street food'

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

describe('LandingPromptBox guidance and hybrid suggestion actions', () => {
  it('shows required chips, optional preferences hint, and unwrapped tips, and closes on Escape', () => {
    const submitted: string[] = []
    render(
      <LandingPromptBox
        isDialogueOpen={false}
        isChatStreaming={false}
        resetSignal={0}
        onSubmitPrompt={(raw) => submitted.push(raw)}
      />,
    )

    const input = screen.getByPlaceholderText(/Lisbon, May 10–14, 2 people/i)
    fireEvent.focus(input)

    expect(screen.getByText('Required')).toBeTruthy()
    expect(screen.getByText('Destination')).toBeTruthy()
    expect(screen.getByText('Exact dates')).toBeTruthy()
    expect(screen.getByText('Travelers')).toBeTruthy()
    expect(screen.getByText('Budget')).toBeTruthy()
    expect(screen.getByText('Optional')).toBeTruthy()
    expect(screen.getByText(/seeing the sunrise/i)).toBeTruthy()
    expect(screen.getByText(/chasing sunshine/i)).toBeTruthy()

    for (const tip of [LISBON_TIP, PRAGUE_TIP, ATHENS_TIP]) {
      const tipSpan = screen.getByText(tip)
      expect(tipSpan.className).not.toContain('truncate')
    }

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(
      screen.queryByRole('region', { name: 'Suggested prompts' }),
    ).toBeNull()
    expect(submitted).toEqual([])
  })

  it('fills and focuses the input without re-opening dropdown or submitting when clicking a tip', () => {
    const submitted: string[] = []
    render(
      <LandingPromptBox
        isDialogueOpen={false}
        isChatStreaming={false}
        resetSignal={0}
        onSubmitPrompt={(raw) => submitted.push(raw)}
      />,
    )

    const input = screen.getByPlaceholderText(/Lisbon, May 10–14, 2 people/i)
    fireEvent.click(input)
    fireEvent.click(screen.getByText(PRAGUE_TIP))

    expect(submitted).toEqual([])
    expect((input as HTMLInputElement).value).toBe(PRAGUE_TIP)
    expect(document.activeElement).toBe(input)
    expect(
      screen.queryByRole('region', { name: 'Suggested prompts' }),
    ).toBeNull()

    const edited = `${PRAGUE_TIP}, vegetarian`
    fireEvent.change(input, { target: { value: edited } })
    fireEvent.click(screen.getByRole('button', { name: 'Search with AI' }))

    expect(submitted).toEqual([edited])
    expect((input as HTMLInputElement).value).toBe('')
  })

  it('submits immediately when clicking the compact right-side send button', () => {
    const submitted: string[] = []
    render(
      <LandingPromptBox
        isDialogueOpen={false}
        isChatStreaming={false}
        resetSignal={0}
        onSubmitPrompt={(raw) => submitted.push(raw)}
      />,
    )

    const input = screen.getByPlaceholderText(/Lisbon, May 10–14, 2 people/i)
    fireEvent.change(input, { target: { value: 'draft text' } })
    fireEvent.focus(input)
    fireEvent.click(
      screen.getByRole('button', { name: `Send prompt: ${ATHENS_TIP}` }),
    )

    expect(submitted).toEqual([ATHENS_TIP])
    expect((input as HTMLInputElement).value).toBe('')
    expect(
      screen.queryByRole('region', { name: 'Suggested prompts' }),
    ).toBeNull()
  })

  it('renders localized guidance chips, optional hint, tips, and send labels for pl and ja', async () => {
    await i18n.changeLanguage('pl')
    const { rerender } = render(
      <LandingPromptBox
        isDialogueOpen={false}
        isChatStreaming={false}
        resetSignal={0}
        onSubmitPrompt={() => {}}
      />,
    )

    const plInput = screen.getByPlaceholderText(/Lizbona, 10–14 maja/i)
    fireEvent.focus(plInput)
    expect(screen.getByText('Wymagane')).toBeTruthy()
    expect(screen.getByText('Kierunek')).toBeTruthy()
    expect(screen.getByText('Dokładne daty')).toBeTruthy()
    expect(screen.getByText('Liczba osób')).toBeTruthy()
    expect(screen.getByText('Budżet')).toBeTruthy()
    expect(
      screen.getByText(/Dodaj specjalne preferencje.*wschód słońca/i),
    ).toBeTruthy()
    expect(
      screen.getByRole('button', { name: /Wyślij propozycję:.*Lizbony/i }),
    ).toBeTruthy()

    await i18n.changeLanguage('ja')
    rerender(
      <LandingPromptBox
        isDialogueOpen={false}
        isChatStreaming={false}
        resetSignal={0}
        onSubmitPrompt={() => {}}
      />,
    )

    expect(screen.getByText('必須')).toBeTruthy()
    expect(screen.getByText('目的地')).toBeTruthy()
    expect(screen.getByText('正確な日程')).toBeTruthy()
    expect(screen.getByText('人数')).toBeTruthy()
    expect(screen.getByText('予算')).toBeTruthy()
    expect(screen.getByText(/朝日を見る/)).toBeTruthy()
    expect(
      screen.getByRole('button', { name: /提案を送信:.*リスボン/ }),
    ).toBeTruthy()
  })
})
