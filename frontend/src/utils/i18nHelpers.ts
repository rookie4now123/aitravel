import i18n, { getCurrentLanguage } from '../i18n'

/** Format an ISO date string (YYYY-MM-DD) in the active UI language using Intl.DateTimeFormat. */
export function formatLocalDate(
  isoDate?: string | null,
  lang = getCurrentLanguage(),
): string {
  if (!isoDate) {
    return ''
  }
  const date = new Date(`${isoDate}T00:00:00`)
  if (Number.isNaN(date.getTime())) {
    return isoDate
  }
  try {
    return new Intl.DateTimeFormat(lang, {
      month: 'short',
      day: 'numeric',
      weekday: 'short',
    }).format(date)
  } catch {
    return isoDate
  }
}

/** Translate an SSE progress event cleanly using its structured stage/tool keys. */
export function translateSseEvent(event: {
  stage?: string
  tool?: string
  args?: Record<string, unknown>
  message?: string
}): string {
  const t = i18n.t.bind(i18n)
  if (event.stage === 'tool_start' || event.stage === 'tool_end') {
    const city = String(event.args?.city || event.args?.to_city || '')
    const map: Record<string, string> = {
      fetch_weather_forecast: t('sse.weather', { city }),
      search_local_guide: t('sse.localGuide', { city }),
      fetch_wikivoyage_guide: t('sse.wikivoyage', { city }),
      search_places: t('sse.places', { city }),
      plan_intercity_route: t('sse.intercity', {
        from: String(event.args?.from_city || ''),
        to: String(event.args?.to_city || ''),
      }),
    }
    if (event.tool && map[event.tool]) {
      return map[event.tool]
    }
  }
  if (event.stage && i18n.exists(`sse.${event.stage}`)) {
    return t(`sse.${event.stage}`)
  }
  return event.message || t('common.loading')
}
