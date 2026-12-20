import axios from 'axios'

import i18n, { getCurrentLanguage } from '../i18n'
import type {
  AgentChatRequestPayload,
  AgentChatResponse,
  AgentObservabilitySummary,
  AgentRunMetrics,
  ApplyWeatherSwapsRequest,
  DemoTripListResponse,
  GuestMemoryItem,
  Itinerary,
  QuotaStatus,
  SseProgressEvent,
  TripDetailResponse,
  TripEditPayload,
  TripListResponse,
  TripRequestPayload,
  TripSaveResponse,
  UserMemoryCreatePayload,
  UserMemoryItem,
  UserMemoryListResponse,
  WeatherConflictResponse,
  WeatherForecastResponse,
  WeatherReplanRequest,
  WeatherReplanResponse,
} from '../types'

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'

const ACTIVE_USER_KEY = 'ai_travel_active_user_id'
const GUEST_MEMORIES_KEY = 'ai_travel_guest_memories'
const canUseStorage = typeof window !== 'undefined'

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 120000,
})

api.interceptors.request.use((config) => {
  config.headers['Accept-Language'] = getCurrentLanguage()
  return config
})

// -------------------- Identity & Visitor Local Storage Helpers --------------------

export function readStoredUserId(): string | null {
  if (!canUseStorage) {
    return null
  }
  try {
    const saved = window.localStorage.getItem(ACTIVE_USER_KEY)
    if (saved !== null) {
      const cleaned = saved.trim()
      return cleaned.length > 0 ? cleaned : null
    }
    const envUser = import.meta.env.VITE_FRONTEND_USER_ID
    return envUser ? String(envUser).trim() || null : null
  } catch {
    return null
  }
}

export function writeStoredUserId(userId: string | null): void {
  if (!canUseStorage) {
    return
  }
  try {
    window.localStorage.setItem(ACTIVE_USER_KEY, userId ? userId.trim() : '')
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export function readGuestMemories(): GuestMemoryItem[] {
  if (!canUseStorage) {
    return []
  }
  try {
    const raw = window.localStorage.getItem(GUEST_MEMORIES_KEY)
    if (!raw) {
      return []
    }
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed
      .filter(
        (item): item is GuestMemoryItem =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.content === 'string' &&
          item.content.trim().length > 0,
      )
      .slice(0, 15)
  } catch {
    return []
  }
}

export function writeGuestMemories(
  items: GuestMemoryItem[],
): GuestMemoryItem[] {
  const normalized = items
    .map((item) => ({
      id: item.id,
      category: item.category,
      content: item.content.trim().slice(0, 300),
    }))
    .filter((item) => item.content.length > 0)
    .slice(0, 15)

  if (canUseStorage) {
    try {
      window.localStorage.setItem(
        GUEST_MEMORIES_KEY,
        JSON.stringify(normalized),
      )
    } catch {
      // Ignore storage errors
    }
  }
  return normalized
}

export function formatGuestMemoriesForApi(items: GuestMemoryItem[]): string[] {
  return items
    .slice(0, 15)
    .map((m) => `[${m.category}] ${m.content}`.trim().slice(0, 300))
    .filter(Boolean)
}

// -------------------- Instant Demos, Quota & Error Formatting --------------------

export function extractDetailMessage(detail: unknown): string | null {
  if (!detail) {
    return null
  }
  if (typeof detail === 'string') {
    const trimmed = detail.trim()
    return trimmed || null
  }
  if (typeof detail === 'object') {
    const record = detail as Record<string, unknown>
    if (
      typeof record.code === 'string' &&
      record.code.trim() &&
      getCurrentLanguage() !== 'en' &&
      i18n.exists(`errors.${record.code.trim()}`)
    ) {
      return i18n.t(`errors.${record.code.trim()}`)
    }
    if (typeof record.message === 'string' && record.message.trim()) {
      return record.message.trim()
    }
    if (typeof record.detail === 'string' && record.detail.trim()) {
      return record.detail.trim()
    }
    try {
      return JSON.stringify(detail)
    } catch {
      return null
    }
  }
  return String(detail)
}

export function extractApiErrorMessage(
  error: unknown,
  fallback = 'Request failed. Check backend connection.',
): string {
  if (axios.isAxiosError(error)) {
    const detailMsg = extractDetailMessage(error.response?.data?.detail)
    if (detailMsg) {
      return detailMsg
    }
    if (error.response) {
      return `Backend returned ${error.response.status}`
    }
    return error.message || fallback
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message
  }
  return fallback
}

export async function listDemoTrips(): Promise<DemoTripListResponse> {
  const response = await api.get<DemoTripListResponse>('/trip/demos')
  return response.data
}

export async function getDemoItinerary(demoId: string): Promise<Itinerary> {
  const response = await api.get<Itinerary>(
    `/trip/demos/${encodeURIComponent(demoId)}`,
  )
  return response.data
}

export async function getQuotaStatus(): Promise<QuotaStatus> {
  const response = await api.get<QuotaStatus>('/trip/quota')
  return response.data
}

// -------------------- Trip Generation, Editing, Persistence --------------------

export async function generateTrip(
  payload: TripRequestPayload,
): Promise<Itinerary> {
  const response = await api.post<Itinerary>('/trip/generate', {
    ...payload,
    language: payload.language ?? getCurrentLanguage(),
  })
  return response.data
}

export async function generateTripWithAgent(
  payload: TripRequestPayload,
): Promise<Itinerary> {
  const response = await api.post<Itinerary>('/trip/agent/generate', {
    ...payload,
    language: payload.language ?? getCurrentLanguage(),
  })
  return response.data
}

export async function chatWithAgent(
  payload: AgentChatRequestPayload,
): Promise<AgentChatResponse> {
  const response = await api.post<AgentChatResponse>('/trip/agent/chat', {
    ...payload,
    language: payload.language ?? getCurrentLanguage(),
  })
  return response.data
}

export async function getChatSession(
  sessionId: string,
): Promise<AgentChatResponse> {
  const response = await api.get<AgentChatResponse>(
    `/trip/agent/chat/${encodeURIComponent(sessionId)}`,
  )
  return response.data
}

export async function getAgentMetrics(
  limit = 20,
): Promise<AgentObservabilitySummary> {
  const response = await api.get<AgentObservabilitySummary>(
    '/trip/agent/metrics',
    {
      params: { limit },
    },
  )
  return response.data
}

export async function editTrip(payload: TripEditPayload): Promise<Itinerary> {
  const response = await api.post<Itinerary>('/trip/edit', {
    ...payload,
    language: payload.language ?? getCurrentLanguage(),
  })
  return response.data
}

export async function saveTrip(
  itinerary: Itinerary,
  userId?: string | null,
): Promise<TripSaveResponse> {
  const response = await api.post<TripSaveResponse>('/trip/save', {
    trip_id: itinerary.trip_id,
    itinerary,
    user_id: userId || null,
  })
  return response.data
}

export async function listTrips(
  userId?: string | null,
): Promise<TripListResponse> {
  const response = await api.get<TripListResponse>('/trip', {
    params: userId ? { user_id: userId } : undefined,
  })
  return response.data
}

export async function getTripDetail(
  tripId: string,
): Promise<TripDetailResponse> {
  const response = await api.get<TripDetailResponse>(
    `/trip/${encodeURIComponent(tripId)}`,
  )
  return response.data
}

export async function deleteTrip(tripId: string): Promise<void> {
  await api.delete(`/trip/${encodeURIComponent(tripId)}`)
}

// -------------------- Member Persistent Memories (/user/{id}/memories) --------------------

export async function listUserMemories(
  userId: string,
): Promise<UserMemoryListResponse> {
  const response = await api.get<UserMemoryListResponse>(
    `/user/${encodeURIComponent(userId)}/memories`,
  )
  return response.data
}

export async function addUserMemory(
  userId: string,
  payload: UserMemoryCreatePayload,
): Promise<UserMemoryItem> {
  const response = await api.post<UserMemoryItem>(
    `/user/${encodeURIComponent(userId)}/memories`,
    payload,
  )
  return response.data
}

export async function deleteUserMemory(
  userId: string,
  memoryId: string,
): Promise<void> {
  await api.delete(
    `/user/${encodeURIComponent(userId)}/memories/${encodeURIComponent(memoryId)}`,
  )
}

export async function clearUserMemories(userId: string): Promise<void> {
  await api.delete(`/user/${encodeURIComponent(userId)}/memories`)
}

// -------------------- Weather & Exports --------------------

export async function fetchWeatherForecast(
  city: string,
  lang = getCurrentLanguage(),
): Promise<WeatherForecastResponse> {
  const response = await api.get<WeatherForecastResponse>('/weather/forecast', {
    params: { city, lang },
  })
  return response.data
}

export async function detectWeatherConflicts(
  itinerary: Itinerary,
  weatherByCity: Record<string, WeatherForecastResponse>,
): Promise<WeatherConflictResponse> {
  const response = await api.post<WeatherConflictResponse>(
    '/weather/conflicts',
    {
      itinerary,
      weather_by_city: weatherByCity,
    },
  )
  return response.data
}

export async function replanDayForWeather(
  tripId: string,
  payload: WeatherReplanRequest,
): Promise<WeatherReplanResponse> {
  const response = await api.post<WeatherReplanResponse>(
    `/trip/${encodeURIComponent(tripId)}/replan-weather`,
    {
      ...payload,
      language: payload.language ?? getCurrentLanguage(),
    },
  )
  return response.data
}

export async function applyWeatherSwaps(
  tripId: string,
  payload: ApplyWeatherSwapsRequest,
): Promise<Itinerary> {
  const response = await api.post<Itinerary>(
    `/trip/${encodeURIComponent(tripId)}/apply-weather-swaps`,
    payload,
  )
  return response.data
}

export function getMarkdownExportUrl(
  tripId: string,
  lang = getCurrentLanguage(),
): string {
  return `${API_BASE_URL}/export/${encodeURIComponent(tripId)}/markdown?lang=${encodeURIComponent(lang)}`
}

export function getPdfExportUrl(
  tripId: string,
  lang = getCurrentLanguage(),
): string {
  return `${API_BASE_URL}/export/${encodeURIComponent(tripId)}/pdf?lang=${encodeURIComponent(lang)}`
}

export function getIcsExportUrl(
  tripId: string,
  lang = getCurrentLanguage(),
): string {
  return `${API_BASE_URL}/export/${encodeURIComponent(tripId)}/ics?lang=${encodeURIComponent(lang)}`
}

// -------------------- Real-Time POST SSE Streaming Helpers --------------------

export interface StreamHandlers<TResult> {
  onProgress?: (event: SseProgressEvent) => void
  onMetrics?: (metrics: AgentRunMetrics) => void
  onResult?: (result: TResult) => void
  onError?: (detail: string) => void
}

async function consumePostSse<TResult>(
  path: string,
  body: unknown,
  handlers: StreamHandlers<TResult>,
  signal?: AbortSignal,
): Promise<TResult> {
  const lang = getCurrentLanguage()
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      'Accept-Language': lang,
    },
    body: JSON.stringify(body),
    signal,
  })

  if (!response.ok) {
    let detail = `Backend returned ${response.status}`
    try {
      const errJson = (await response.json()) as { detail?: unknown } | null
      const extracted = extractDetailMessage(errJson?.detail)
      if (extracted) {
        detail = extracted
      }
    } catch {
      // ignore non-json error bodies
    }
    throw new Error(detail)
  }

  if (!response.body) {
    throw new Error('Streaming response body unavailable.')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let finalResult: TResult | null = null
  let streamError: string | null = null

  const parseSseBlock = (
    rawBlock: string,
  ): { result?: TResult; error?: string } => {
    const trimmed = rawBlock.trim()
    if (!trimmed || trimmed.startsWith(':')) {
      return {}
    }
    let eventName = 'message'
    const dataLines: string[] = []
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim())
      }
    }
    if (!dataLines.length) {
      return {}
    }
    const rawData = dataLines.join('\n')
    try {
      const parsed = JSON.parse(rawData)
      if (eventName === 'progress') {
        handlers.onProgress?.(parsed as SseProgressEvent)
      } else if (eventName === 'metrics') {
        handlers.onMetrics?.(parsed as AgentRunMetrics)
      } else if (eventName === 'result') {
        const result = parsed as TResult
        handlers.onResult?.(result)
        return { result }
      } else if (eventName === 'error') {
        const errDetail =
          extractDetailMessage(parsed?.detail) || 'Streaming execution failed.'
        handlers.onError?.(errDetail)
        return { error: errDetail }
      }
    } catch {
      // ignore malformed SSE chunk
    }
    return {}
  }

  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split(/\r?\n\r?\n/)
    buffer = parts.pop() ?? ''
    for (const part of parts) {
      const outcome = parseSseBlock(part)
      if ('result' in outcome && outcome.result !== undefined) {
        finalResult = outcome.result
      }
      if ('error' in outcome && outcome.error !== undefined) {
        streamError = outcome.error
      }
    }
  }
  if (buffer.trim()) {
    const outcome = parseSseBlock(buffer)
    if ('result' in outcome && outcome.result !== undefined) {
      finalResult = outcome.result
    }
    if ('error' in outcome && outcome.error !== undefined) {
      streamError = outcome.error
    }
  }

  if (streamError !== null) {
    throw new Error(streamError)
  }
  if (finalResult === null) {
    throw new Error('Stream ended without a final result.')
  }
  return finalResult
}

export function streamTripWithAgent(
  payload: TripRequestPayload,
  handlers: StreamHandlers<Itinerary>,
  signal?: AbortSignal,
): Promise<Itinerary> {
  return consumePostSse<Itinerary>(
    '/trip/agent/generate/stream',
    { ...payload, language: payload.language ?? getCurrentLanguage() },
    handlers,
    signal,
  )
}

export function streamChatWithAgent(
  payload: AgentChatRequestPayload,
  handlers: StreamHandlers<AgentChatResponse>,
  signal?: AbortSignal,
): Promise<AgentChatResponse> {
  return consumePostSse<AgentChatResponse>(
    '/trip/agent/chat/stream',
    { ...payload, language: payload.language ?? getCurrentLanguage() },
    handlers,
    signal,
  )
}

export default api
