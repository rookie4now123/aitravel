// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import i18n, {
  SUPPORTED_LANGUAGES,
  getCurrentLanguage,
  normalizeLanguageCode,
} from './i18n'
import LanguageSwitcher from './components/layout/LanguageSwitcher'
import {
  extractDetailMessage,
  fetchWeatherForecast,
  getIcsExportUrl,
  getMarkdownExportUrl,
  getPdfExportUrl,
  streamChatWithAgent,
} from './services/api'
import { applySseProgressEvent } from './components/plan/SseProgressPanel'
import { formatLocalDate, translateSseEvent } from './utils/i18nHelpers'
import { formatWeatherDate } from './utils/tripFormatters'

afterEach(async () => {
  await i18n.changeLanguage('en')
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('Frontend i18n configuration & language switcher', () => {
  it('normalizes regional codes and switches across all 7 languages', async () => {
    expect(i18n.hasResourceBundle('en', 'translation')).toBe(true)
    expect(i18n.hasResourceBundle('ja', 'translation')).toBe(false)
    expect(i18n.hasResourceBundle('de', 'translation')).toBe(false)

    expect(normalizeLanguageCode('pl-PL')).toBe('pl')
    expect(normalizeLanguageCode('pt_BR')).toBe('pt')
    expect(normalizeLanguageCode('ja-JP')).toBe('ja')
    expect(normalizeLanguageCode('unknown')).toBe('en')

    for (const lang of SUPPORTED_LANGUAGES) {
      await i18n.changeLanguage(lang.code)
      expect(getCurrentLanguage()).toBe(lang.code)
      expect(document.documentElement.lang).toBe(lang.code)
    }

    expect(i18n.hasResourceBundle('ja', 'translation')).toBe(true)
  })

  it('updates active language from LanguageSwitcher pill dropdown including icon clicks', async () => {
    const { container } = render(<LanguageSwitcher compact />)
    const trigger = screen.getByRole('button', { name: 'Language' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    // Clicking the leading globe icon inside the pill trigger opens the aligned listbox
    const iconEl = container.querySelector('svg')
    expect(iconEl).not.toBeNull()
    fireEvent.click(iconEl as SVGElement)

    const listbox = screen.getByRole('listbox', { name: 'Language' })
    expect(listbox.className).toContain('right-0')
    expect(listbox.className).toContain('top-[calc(100%+6px)]')

    fireEvent.click(screen.getByRole('option', { name: /JA · 日本語/ }))
    await vi.waitFor(() => {
      expect(getCurrentLanguage()).toBe('ja')
    })
    expect(document.documentElement.lang).toBe('ja')
    expect(screen.queryByRole('listbox', { name: 'Language' })).toBeNull()
  })

  it('forwards active language in API payloads, weather queries, and export URLs', async () => {
    await i18n.changeLanguage('pl')
    expect(getMarkdownExportUrl('trip_1')).toContain('lang=pl')
    expect(getPdfExportUrl('trip_1')).toContain('lang=pl')
    expect(getIcsExportUrl('trip_1')).toContain('/export/trip_1/ics')
    expect(getIcsExportUrl('trip_1')).toContain('lang=pl')

    const fetchSpy = vi
      .fn()
      .mockResolvedValue(
        new Response(
          'event: result\ndata: {"session_id":"s1","status":"needs_clarification","assistant_message":"Cześć","missing_mandatory":["destination","dates"],"awaiting_optional_preferences":false,"extracted_slots":{"destinations":[],"return_to_origin":true,"intercity_transport":"auto","preferences":[],"dietary_preferences":[]},"itinerary":null,"history":[],"language":"pl"}\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
      )
    vi.stubGlobal('fetch', fetchSpy)

    await streamChatWithAgent({ message: 'Cześć' }, {})
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(String(init.body)).language).toBe('pl')
    expect((init.headers as Record<string, string>)['Accept-Language']).toBe(
      'pl',
    )

    expect(typeof fetchWeatherForecast).toBe('function')
  })

  it('localizes dates, SSE events, and 429 quota error codes for non-English locales', async () => {
    await i18n.changeLanguage('ja')
    expect(formatLocalDate('2026-12-10')).toContain('12')
    expect(formatWeatherDate('2026-12-10', '4')).not.toBe('12-10 · Thu')

    expect(
      translateSseEvent({
        stage: 'tool_start',
        tool: 'fetch_weather_forecast',
        args: { city: 'Tokyo' },
      }),
    ).toContain('Tokyo')

    const steps = applySseProgressEvent([], {
      stage: 'tool_start',
      tool: 'plan_intercity_route',
      args: { from_city: 'Warsaw', to_city: 'Tokyo' },
      message: 'Checking route...',
    })
    expect(steps[0].message).toContain('Warsaw')
    expect(steps[0].message).toContain('Tokyo')
    expect(steps[0].message).not.toBe('Checking route...')

    expect(
      extractDetailMessage({
        code: 'ip_daily_plan_limit_reached',
        message: 'English fallback',
      }),
    ).toContain('上限')
  })
})
