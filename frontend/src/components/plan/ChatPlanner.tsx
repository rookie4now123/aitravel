import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { getChatSession, streamChatWithAgent } from '../../services/api'
import type {
  AgentChatResponse,
  AgentRunMetrics,
  ChatMessageItem,
  Itinerary,
  SseProgressEvent,
  TripSlots,
} from '../../types'
import SseProgressPanel from './SseProgressPanel'
import type { SseStepItem } from './SseProgressPanel'
import { buildSlotChips } from './slotChips'
import type { MiniBarExpansionOrigin } from '../../utils/motion'
import { useCompactReflow } from '../../utils/useCompactReflow'
import { isGenerationProgressStage } from '../../utils/generationStages'

function offsetDate(daysFromToday: number): string {
  const d = new Date()
  d.setDate(d.getDate() + daysFromToday)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const STICKY_NOTE_STYLES = [
  {
    bg: 'bg-[var(--miro-yellow-light)] border-[var(--miro-yellow-deep)]/30',
    tagBg: 'bg-[#ffd02f] text-[#1c1c1e]',
    label: 'Multi-City',
  },
  {
    bg: 'bg-[var(--miro-teal-light)] border-[var(--miro-teal)]/30',
    tagBg: 'bg-[var(--miro-canvas)] text-[var(--miro-moss-dark)]',
    label: 'City Break',
  },
  {
    bg: 'bg-[var(--miro-rose-light)] border-[#e8a8d8]/50',
    tagBg: 'bg-[var(--miro-canvas)] text-[#1c1c1e]',
    label: 'Road Trip',
  },
]

type Props = {
  activeUserId: string | null
  guestMemoryStrings: string[]
  chatSessionId: string | null
  latestItinerary: Itinerary | null
  sseSteps: SseStepItem[]
  sseStatusText: string
  lastMetrics: AgentRunMetrics | null
  hideInlineProgress?: boolean
  pendingInitialPrompt?: string | null
  onConsumeInitialPrompt?: () => void
  onResetToLanding?: () => void
  onRegisterCancel?: (cancelFn: (() => void) | null) => void
  onGenerationCompleted?: (
    itinerary: Itinerary,
    metrics?: AgentRunMetrics | null,
  ) => void
  onGenerationAborted?: () => void
  onChatSessionChange: (sessionId: string | null) => void
  onGenerated: (
    itinerary: Itinerary,
    metrics?: AgentRunMetrics | null,
    openResultPage?: boolean,
  ) => void
  onOpenResult: (transitionOrigin?: MiniBarExpansionOrigin) => void
  onUseSlotsInForm: (slots: TripSlots) => void
  onResetProgress: () => void
  onProgressEvent: (ev: SseProgressEvent) => void
  onMetricsReceived: (metrics: AgentRunMetrics) => void
  onProgressFinished: (metrics?: AgentRunMetrics | null) => void
  onProgressError: (msg: string) => void
  onQuotaChanged?: () => void
}

export default function ChatPlanner({
  activeUserId,
  guestMemoryStrings,
  chatSessionId,
  latestItinerary,
  sseSteps,
  sseStatusText,
  lastMetrics,
  hideInlineProgress = false,
  pendingInitialPrompt,
  onConsumeInitialPrompt,
  onResetToLanding,
  onRegisterCancel,
  onGenerationCompleted,
  onGenerationAborted,
  onChatSessionChange,
  onGenerated,
  onOpenResult,
  onUseSlotsInForm,
  onResetProgress,
  onProgressEvent,
  onMetricsReceived,
  onProgressFinished,
  onProgressError,
  onQuotaChanged,
}: Props) {
  const [chatInput, setChatInput] = useState('')
  const [chatHistory, setChatHistory] = useState<ChatMessageItem[]>([])
  const [chatSlots, setChatSlots] = useState<TripSlots | null>(null)
  const [missingMandatory, setMissingMandatory] = useState<string[]>([])
  const [chatItineraryReady, setChatItineraryReady] = useState(false)
  const [isChatStreaming, setIsChatStreaming] = useState(false)

  const chatFeedRef = useRef<HTMLDivElement | null>(null)
  const slotsContainerRef = useRef<HTMLDivElement | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const chatHistoryRef = useRef(chatHistory)
  chatHistoryRef.current = chatHistory
  const isChatStreamingRef = useRef(isChatStreaming)
  isChatStreamingRef.current = isChatStreaming
  const sentInitialPromptRef = useRef<string | null>(null)
  const readyBarRef = useRef<HTMLDivElement | null>(null)
  const readyBadgeRef = useRef<HTMLDivElement | null>(null)
  const readyTitleRef = useRef<HTMLDivElement | null>(null)
  const readyMetaRef = useRef<HTMLDivElement | null>(null)

  const slotChips = useMemo(
    () => buildSlotChips(chatSlots, missingMandatory),
    [chatSlots, missingMandatory],
  )

  const slotKeys = useMemo(() => slotChips.map((c) => c.key), [slotChips])
  const slotLayoutSignature = useMemo(
    () => slotChips.map((c) => `${c.key}:${c.label}`).join('\u0000'),
    [slotChips],
  )

  const { setItemRef: setSlotRef } = useCompactReflow({
    keys: slotKeys,
    layoutSignature: slotLayoutSignature,
    axis: 'xy',
    containerRef: slotsContainerRef,
  })

  function handleOpenBoardFromReadyBar() {
    const barElement = readyBarRef.current
    if (!barElement) {
      onOpenResult()
      return
    }
    onOpenResult({
      barElement,
      badgeElement: readyBadgeRef.current,
      titleElement: readyTitleRef.current,
      metaElement: readyMetaRef.current,
    })
  }

  const quickPrompts = useMemo(() => {
    const startA = offsetDate(14)
    const startB = offsetDate(21)
    const endB = offsetDate(23)
    const startC = offsetDate(10)
    const endC = offsetDate(13)
    return [
      `From Warsaw to Miami (3 days) and Los Angeles (4 days) starting ${startA}, 2 people, budget $4800`,
      `Plan 3 days in Krakow from ${startB} to ${endB}, 2 people, budget $900, love Old Town & cafes`,
      `One-way road trip from Los Angeles to San Francisco, ${startC} to ${endC}, driving by car`,
    ]
  }, [])

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (!chatSessionId || chatHistory.length > 0 || isChatStreaming) {
      return
    }
    let cancelled = false
    async function restoreChat() {
      try {
        const res = await getChatSession(chatSessionId as string)
        if (
          !cancelled &&
          !isChatStreamingRef.current &&
          chatHistoryRef.current.length === 0
        ) {
          setChatHistory(res.history)
          setChatSlots(res.extracted_slots)
          setMissingMandatory(res.missing_mandatory)
          setChatItineraryReady(Boolean(res.itinerary))
        }
      } catch {
        if (!cancelled) {
          onChatSessionChange(null)
          onResetToLanding?.()
        }
      }
    }
    void restoreChat()
    return () => {
      cancelled = true
    }
  }, [
    chatSessionId,
    chatHistory.length,
    isChatStreaming,
    onChatSessionChange,
    onResetToLanding,
  ])

  useEffect(() => {
    if (chatFeedRef.current) {
      chatFeedRef.current.scrollTop = chatFeedRef.current.scrollHeight
    }
  }, [chatHistory, isChatStreaming, sseSteps.length, chatItineraryReady])

  const handleStopStreaming = useCallback(() => {
    abortControllerRef.current?.abort()
  }, [])

  useEffect(() => {
    if (!onRegisterCancel) {
      return
    }
    onRegisterCancel(isChatStreaming ? handleStopStreaming : null)
    return () => {
      onRegisterCancel(null)
    }
  }, [handleStopStreaming, isChatStreaming, onRegisterCancel])

  async function handleSendChat(overrideMessage?: string) {
    const raw = (overrideMessage ?? chatInput).trim()
    if (!raw || isChatStreaming) {
      return
    }

    const optimisticMsg: ChatMessageItem = {
      role: 'user',
      content: raw,
      created_at: new Date().toISOString(),
    }
    setChatHistory((prev) => [...prev, optimisticMsg])
    if (!overrideMessage) {
      setChatInput('')
    }
    setIsChatStreaming(true)
    onResetProgress()

    const controller = new AbortController()
    abortControllerRef.current = controller
    let streamedMetrics: AgentRunMetrics | null = null
    const streamState: { sawGeneration: boolean } = { sawGeneration: false }

    try {
      const response: AgentChatResponse = await streamChatWithAgent(
        {
          message: raw,
          session_id: chatSessionId,
          user_id: activeUserId,
          guest_memories: activeUserId ? [] : guestMemoryStrings,
          current_itinerary:
            !chatSessionId && latestItinerary ? latestItinerary : undefined,
        },
        {
          onProgress: (ev) => {
            if (isGenerationProgressStage(ev.stage)) {
              streamState.sawGeneration = true
            }
            onProgressEvent(ev)
          },
          onMetrics: (m) => {
            streamedMetrics = m
            onMetricsReceived(m)
          },
        },
        controller.signal,
      )

      onChatSessionChange(response.session_id)
      setChatHistory(response.history)
      setChatSlots(response.extracted_slots)
      setMissingMandatory(response.missing_mandatory)
      onProgressFinished(streamedMetrics)

      if (response.itinerary) {
        setChatItineraryReady(true)
        if (streamState.sawGeneration && onGenerationCompleted) {
          onGenerationCompleted(response.itinerary, streamedMetrics)
        } else {
          onGenerated(response.itinerary, streamedMetrics, false)
        }
        if (response.status === 'itinerary_updated') {
          toast.success('Itinerary updated from your message!')
        } else {
          toast.success('Your itinerary is ready!')
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        onProgressError('Generation stopped by user.')
        onGenerationAborted?.()
        setChatHistory((prev) => [
          ...prev,
          {
            role: 'assistant',
            content:
              'Generation stopped. Feel free to adjust your prompt and try again.',
            created_at: new Date().toISOString(),
          },
        ])
        return
      }

      console.error(err)
      const msg =
        err instanceof Error
          ? err.message
          : 'Chat request failed. Check backend connection.'
      onProgressError(msg)
      toast.error(msg)
      setChatHistory((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `Request error: ${msg}`,
          created_at: new Date().toISOString(),
        },
      ])
    } finally {
      abortControllerRef.current = null
      setIsChatStreaming(false)
      onQuotaChanged?.()
    }
  }

  const handleSendChatRef = useRef(handleSendChat)
  handleSendChatRef.current = handleSendChat

  useEffect(() => {
    const prompt = pendingInitialPrompt?.trim()
    if (!prompt || sentInitialPromptRef.current === prompt) {
      return
    }
    sentInitialPromptRef.current = prompt
    onConsumeInitialPrompt?.()
    void handleSendChatRef.current(prompt)
  }, [onConsumeInitialPrompt, pendingInitialPrompt])

  function handleResetChat() {
    sentInitialPromptRef.current = null
    onChatSessionChange(null)
    setChatHistory([])
    setChatSlots(null)
    setMissingMandatory([])
    setChatItineraryReady(false)
    onResetProgress()
    onResetToLanding?.()
  }

  return (
    <Card className="border-[var(--miro-hairline)]">
      <CardHeader className="pb-4 border-b border-[var(--miro-hairline-soft)]">
        <CardTitle className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="rounded-full bg-[var(--miro-surface-featured)] px-3 py-1 text-xs font-semibold text-[var(--miro-blue)]">
              AI Agent
            </span>
            <span className="text-xl sm:text-[22px] font-medium">
              Conversational Trip Canvas
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {chatSlots && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isChatStreaming}
                onClick={() => onUseSlotsInForm(chatSlots)}
              >
                Edit in Form
              </Button>
            )}
            {chatItineraryReady && latestItinerary && (
              <Button
                type="button"
                size="sm"
                variant="blue"
                onClick={handleOpenBoardFromReadyBar}
              >
                Open Trip Board →
              </Button>
            )}
            {chatHistory.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isChatStreaming}
                onClick={handleResetChat}
              >
                New Trip
              </Button>
            )}
          </div>
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-4 pt-5">
        {/* Live Extracted Slots Bar */}
        {chatSlots && (
          <div
            ref={slotsContainerRef}
            className="flex flex-wrap gap-2 border-b border-[var(--miro-hairline-soft)] pb-4"
          >
            {slotChips.map((chip) => (
              <span
                key={chip.key}
                ref={(el) => setSlotRef(chip.key, el)}
                data-slot-key={chip.key}
                className={chip.className}
              >
                {chip.label}
              </span>
            ))}
          </div>
        )}

        {/* Chat Messages Feed */}
        <div
          ref={chatFeedRef}
          className="flex flex-col gap-3 max-h-[460px] overflow-y-auto pr-1"
        >
          {chatHistory.length === 0 ? (
            <div className="space-y-4 py-2">
              <p className="text-sm text-[var(--miro-slate)]">
                Tell me your departure city, worldwide stops, dates, budget, or
                transport style—or click a sticky note below to launch a live
                route:
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {quickPrompts.map((prompt, idx) => {
                  const style =
                    STICKY_NOTE_STYLES[idx % STICKY_NOTE_STYLES.length]
                  return (
                    <button
                      key={prompt}
                      type="button"
                      className={`miro-sticky-note rounded-2xl border p-4 text-left space-y-2.5 cursor-pointer hover:-translate-y-0.5 motion-reduce:transform-none ${style.bg}`}
                      onClick={() => void handleSendChat(prompt)}
                    >
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${style.tagBg}`}
                      >
                        {style.label}
                      </span>
                      <div className="text-xs sm:text-[13px] font-medium leading-relaxed text-[var(--miro-ink)]">
                        {prompt}
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : (
            chatHistory.map((item, idx) => (
              <div
                key={`${item.created_at}_${idx}`}
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                  item.role === 'user'
                    ? 'self-end rounded-br-sm bg-[var(--miro-primary)] text-[var(--miro-on-primary)]'
                    : 'self-start rounded-bl-sm bg-[var(--miro-surface)] border border-[var(--miro-hairline)] text-[var(--miro-ink)]'
                }`}
              >
                {item.content}
              </div>
            ))
          )}

          {/* Inline Live SSE Progress inside chat feed */}
          {isChatStreaming && !hideInlineProgress && (
            <div className="self-start w-full max-w-[92%]">
              <SseProgressPanel
                compact
                isRunning
                steps={sseSteps}
                statusText={sseStatusText}
                metrics={lastMetrics}
                onCancel={handleStopStreaming}
              />
            </div>
          )}

          {/* Inline Itinerary Ready Callout */}
          {!isChatStreaming && chatItineraryReady && latestItinerary && (
            <div
              ref={readyBarRef}
              className="self-start w-full max-w-[92%] rounded-2xl border border-[var(--miro-teal)]/40 bg-[var(--miro-teal-light)] p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="space-y-1">
                <div
                  ref={readyBadgeRef}
                  className="inline-block rounded-full bg-[var(--miro-success)] px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white"
                >
                  Itinerary Ready
                </div>
                <div
                  ref={readyTitleRef}
                  className="w-fit text-base font-medium text-[var(--miro-ink-deep)]"
                >
                  {latestItinerary.origin
                    ? `${latestItinerary.origin} → ${latestItinerary.destination}`
                    : latestItinerary.destination}
                </div>
                <div
                  ref={readyMetaRef}
                  className="w-fit text-xs text-[var(--miro-moss-dark)] font-medium"
                >
                  {latestItinerary.days.length} days · Est. $
                  {latestItinerary.estimated_budget.toFixed(0)}
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={handleOpenBoardFromReadyBar}
              >
                View Full Board &amp; Map →
              </Button>
            </div>
          )}
        </div>

        {/* Chat Input Row */}
        <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
          <Input
            value={chatInput}
            disabled={isChatStreaming}
            onChange={(e) => setChatInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void handleSendChat()
              }
            }}
            placeholder="e.g., '2 weeks from Warsaw to Miami (4 days) and LA (5 days)' or 'Make Day 2 more relaxed'"
          />
          {isChatStreaming ? (
            <Button
              type="button"
              variant="outline"
              onClick={handleStopStreaming}
            >
              Stop
            </Button>
          ) : (
            <Button
              type="button"
              disabled={!chatInput.trim()}
              onClick={() => void handleSendChat()}
            >
              Send
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
