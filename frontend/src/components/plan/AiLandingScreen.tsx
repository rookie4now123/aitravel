import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Loader2, RotateCcw, Search, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import '../../i18n'
import LanguageSwitcher from '../layout/LanguageSwitcher'
import ThemeDropdown from '../layout/ThemeDropdown'
import type { ThemeMode } from '../../utils/theme'
import { getChatSession, streamChatWithAgent } from '../../services/api'
import type {
  AgentChatResponse,
  AgentRunMetrics,
  ChatMessageItem,
  Itinerary,
  SseProgressEvent,
  TripSlots,
} from '../../types'
import type { MiniBarExpansionOrigin } from '../../utils/motion'
import { useCompactReflow } from '../../utils/useCompactReflow'
import { isGenerationProgressStage } from '../../views/GeneratingView'
import { buildSlotChips } from './slotChips'

const PRESET_ORIGINS = [
  'Ostrava',
  'Warsaw',
  'Prague',
  'London',
  'Paris',
  'New York',
  'Tokyo',
]

const QUICK_SUGGESTIONS = [
  'Flights to Lisbon in May',
  'Weekend in Prague for 2 people',
  'Holiday in Athens for a week',
]

function FourPointSparkle({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 2L14.4 9.6L22 12L14.4 14.4L12 22L9.6 14.4L2 12L9.6 9.6L12 2Z" />
    </svg>
  )
}

function BrandMark() {
  return (
    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#ffd02f] text-[#1c1c1e] font-semibold shadow-xs shrink-0">
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M4 19V5L9.5 13L15 5V19M15 11.5L20 5V19"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  )
}

type Props = {
  activeUserId: string | null
  guestMemoryStrings: string[]
  chatSessionId: string | null
  latestItinerary: Itinerary | null
  themeMode?: ThemeMode
  onChangeThemeMode?: (mode: ThemeMode) => void
  onShowHistory?: () => void
  onShowMemory?: () => void
  onChatSessionChange: (sessionId: string | null) => void
  onGenerated: (
    itinerary: Itinerary,
    metrics?: AgentRunMetrics | null,
    openResultPage?: boolean,
  ) => void
  onOpenResult: (transitionOrigin?: MiniBarExpansionOrigin) => void
  onResetProgress: () => void
  onProgressEvent: (ev: SseProgressEvent) => void
  onMetricsReceived: (metrics: AgentRunMetrics) => void
  onProgressFinished: (metrics?: AgentRunMetrics | null) => void
  onProgressError: (msg: string) => void
  onRegisterCancel?: (cancelFn: (() => void) | null) => void
  onGenerationCompleted?: (
    itinerary: Itinerary,
    metrics?: AgentRunMetrics | null,
  ) => void
  onGenerationAborted?: () => void
  onSessionStateChange?: (active: boolean) => void
}

export default function AiLandingScreen({
  activeUserId,
  guestMemoryStrings,
  chatSessionId,
  latestItinerary,
  themeMode,
  onChangeThemeMode,
  onShowHistory,
  onShowMemory,
  onChatSessionChange,
  onGenerated,
  onOpenResult,
  onResetProgress,
  onProgressEvent,
  onMetricsReceived,
  onProgressFinished,
  onProgressError,
  onRegisterCancel,
  onGenerationCompleted,
  onGenerationAborted,
  onSessionStateChange,
}: Props) {
  const { t } = useTranslation()
  const [inputText, setInputText] = useState('')
  const [selectedOrigin, setSelectedOrigin] = useState('')
  const [customOriginInput, setCustomOriginInput] = useState('')
  const [originMenuOpen, setOriginMenuOpen] = useState(false)
  const [suggestionsOpen, setSuggestionsOpen] = useState(false)

  const [chatHistory, setChatHistory] = useState<ChatMessageItem[]>([])
  const [chatSlots, setChatSlots] = useState<TripSlots | null>(null)
  const [missingMandatory, setMissingMandatory] = useState<string[]>([])
  const [chatItineraryReady, setChatItineraryReady] = useState(false)
  const [isChatStreaming, setIsChatStreaming] = useState(false)

  const originDropdownRef = useRef<HTMLDivElement | null>(null)
  const searchBoxContainerRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const chatFeedRef = useRef<HTMLDivElement | null>(null)
  const slotsContainerRef = useRef<HTMLDivElement | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const chatHistoryRef = useRef(chatHistory)
  chatHistoryRef.current = chatHistory
  const isChatStreamingRef = useRef(isChatStreaming)
  isChatStreamingRef.current = isChatStreaming
  const readyBarRef = useRef<HTMLDivElement | null>(null)
  const readyBadgeRef = useRef<HTMLDivElement | null>(null)
  const readyTitleRef = useRef<HTMLDivElement | null>(null)
  const readyMetaRef = useRef<HTMLDivElement | null>(null)

  const isDialogueOpen = chatHistory.length > 0 || isChatStreaming

  useEffect(() => {
    onSessionStateChange?.(isDialogueOpen)
  }, [isDialogueOpen, onSessionStateChange])

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort()
    }
  }, [])

  // Restore existing chat session if present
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
        }
      }
    }
    void restoreChat()
    return () => {
      cancelled = true
    }
  }, [chatSessionId, chatHistory.length, isChatStreaming, onChatSessionChange])

  // Close origin dropdown and suggestions popover on outside pointerdown or Escape
  useEffect(() => {
    if (!originMenuOpen && !suggestionsOpen) {
      return
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (!target) {
        return
      }
      if (
        originMenuOpen &&
        originDropdownRef.current &&
        !originDropdownRef.current.contains(target)
      ) {
        setOriginMenuOpen(false)
      }
      if (
        suggestionsOpen &&
        searchBoxContainerRef.current &&
        !searchBoxContainerRef.current.contains(target)
      ) {
        setSuggestionsOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOriginMenuOpen(false)
        setSuggestionsOpen(false)
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [originMenuOpen, suggestionsOpen])

  useEffect(() => {
    if (chatFeedRef.current) {
      chatFeedRef.current.scrollTop = chatFeedRef.current.scrollHeight
    }
  }, [chatHistory, isChatStreaming, chatItineraryReady])

  const slotChips = useMemo(
    () => buildSlotChips(chatSlots, missingMandatory, t),
    [chatSlots, missingMandatory, t],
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

  function formatPromptWithOrigin(rawText: string): string {
    const trimmed = rawText.trim()
    if (!trimmed) {
      return ''
    }
    if (!isDialogueOpen && selectedOrigin && !/\bfrom\b/i.test(trimmed)) {
      return `From ${selectedOrigin}: ${trimmed}`
    }
    return trimmed
  }

  async function sendMessage(rawOverride?: string) {
    const raw = formatPromptWithOrigin(rawOverride ?? inputText)
    if (!raw || isChatStreaming) {
      if (!raw) {
        inputRef.current?.focus()
      }
      return
    }

    setSuggestionsOpen(false)
    setOriginMenuOpen(false)

    const optimisticMsg: ChatMessageItem = {
      role: 'user',
      content: raw,
      created_at: new Date().toISOString(),
    }
    setChatHistory((prev) => [...prev, optimisticMsg])
    setInputText('')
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
          toast.success(t('landing.itineraryUpdatedToast'))
        } else {
          toast.success(t('landing.itineraryReadyToast'))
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
            content: t('landing.generationStopped'),
            created_at: new Date().toISOString(),
          },
        ])
        return
      }

      console.error(err)
      const msg =
        err instanceof Error ? err.message : t('landing.connectionError')
      onProgressError(msg)
      toast.error(msg)
      setChatHistory((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: t('landing.requestError', { message: msg }),
          created_at: new Date().toISOString(),
        },
      ])
    } finally {
      abortControllerRef.current = null
      setIsChatStreaming(false)
    }
  }

  function handleResetSession() {
    if (isChatStreaming) {
      abortControllerRef.current?.abort()
    }
    onChatSessionChange(null)
    setChatHistory([])
    setChatSlots(null)
    setMissingMandatory([])
    setChatItineraryReady(false)
    setInputText('')
    setSuggestionsOpen(false)
    onResetProgress()
  }

  function handleApplyCustomOrigin() {
    const cleaned = customOriginInput.trim()
    setSelectedOrigin(cleaned)
    setCustomOriginInput('')
    setOriginMenuOpen(false)
  }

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

  const translatedSuggestions = t('landing.suggestions', {
    returnObjects: true,
  })
  const quickSuggestions = Array.isArray(translatedSuggestions)
    ? translatedSuggestions
    : QUICK_SUGGESTIONS

  return (
    <section
      aria-label={t('landing.searchAria')}
      className="relative min-h-screen w-full miro-board-grid flex flex-col px-4 sm:px-8 py-6 overflow-x-clip"
    >
      {/* Subtle Miro pastel ambient glows matching website palette */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 h-72 w-[38rem] rounded-full bg-[#ffd02f]/18 blur-3xl dark:bg-[#ffd02f]/8" />
        <div className="absolute bottom-8 left-[12%] h-56 w-72 rounded-full bg-[#0fbcb0]/14 blur-3xl dark:bg-[#0fbcb0]/8" />
        <div className="absolute top-1/3 right-[10%] h-56 w-72 rounded-full bg-[#4262ff]/12 blur-3xl dark:bg-[#4262ff]/10" />
      </div>

      {/* Minimal Brand Top Bar */}
      <div className="relative z-20 w-full max-w-[920px] mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <BrandMark />
          <span className="text-lg font-semibold tracking-tight text-[var(--miro-ink-deep)] leading-none">
            {t('common.brandName')}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--miro-surface-yellow)] border border-[var(--miro-yellow-deep)]/30 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--miro-yellow-dark)]">
            <Sparkles className="h-3 w-3" />
            {t('common.beta')}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {onShowHistory && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onShowHistory}
            >
              {t('nav.savedTrips')}
            </Button>
          )}
          {onShowMemory && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onShowMemory}
            >
              {t('nav.preferencesMetrics')}
            </Button>
          )}
          {themeMode && onChangeThemeMode && (
            <ThemeDropdown themeMode={themeMode} onChange={onChangeThemeMode} />
          )}
          <LanguageSwitcher compact />
          {latestItinerary && (
            <Button
              type="button"
              size="sm"
              variant="blue"
              onClick={handleOpenBoardFromReadyBar}
            >
              {t('landing.openTripBoard')}
            </Button>
          )}
          {isDialogueOpen && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isChatStreaming}
              onClick={handleResetSession}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t('landing.newTrip')}
            </Button>
          )}
        </div>
      </div>

      {/* Centered AI Prompt + In-Place Dialogue (stays right here without switching windows) */}
      <div
        className={`relative z-10 w-full max-w-[680px] mx-auto flex flex-col items-center text-center transition-all duration-300 ${
          isDialogueOpen ? 'pt-6 sm:pt-10 pb-8' : 'my-auto py-12'
        }`}
      >
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--miro-surface-featured)] border border-[var(--miro-blue)]/20 px-3.5 py-1 text-xs font-semibold text-[var(--miro-blue)]">
          <Sparkles className="h-3.5 w-3.5" />
          {t('landing.assistantBadge')}
        </span>

        <h1 className="mt-4 text-4xl sm:text-5xl md:text-[58px] font-medium tracking-[-1.5px] leading-[1.06] text-[var(--miro-ink-deep)]">
          {t('landing.headline')}
        </h1>

        <p className="mt-3 text-sm sm:text-base text-[var(--miro-slate)] max-w-xl leading-relaxed">
          {t('landing.subtitle')}
        </p>

        {/* Origin Selector Pill ("From: ...") */}
        <div ref={originDropdownRef} className="relative mt-6">
          <button
            type="button"
            aria-expanded={originMenuOpen}
            aria-haspopup="listbox"
            onClick={() => setOriginMenuOpen((prev) => !prev)}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--miro-hairline-strong)] bg-[var(--miro-canvas)] hover:bg-[var(--miro-surface)] px-4 py-2 text-sm font-medium text-[var(--miro-ink)] shadow-xs transition cursor-pointer"
          >
            <span className="h-2 w-2 rounded-full bg-[var(--miro-teal)]" />
            <span>
              {t('landing.fromPrefix', {
                origin: selectedOrigin || t('landing.anywhere'),
              })}
            </span>
            <ChevronDown
              className={`h-4 w-4 text-[var(--miro-slate)] transition-transform duration-150 ${
                originMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {originMenuOpen && (
            <div
              role="listbox"
              aria-label={t('landing.departureCityLabel')}
              className="absolute left-1/2 -translate-x-1/2 mt-2 w-64 rounded-2xl border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] p-2 text-left text-[var(--miro-ink)] shadow-xl z-30"
            >
              <div className="flex items-center gap-1.5 p-1 pb-2 border-b border-[var(--miro-hairline-soft)]">
                <input
                  type="text"
                  value={customOriginInput}
                  onChange={(e) => setCustomOriginInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      handleApplyCustomOrigin()
                    }
                  }}
                  placeholder={t('landing.typeDepartureCity')}
                  className="flex-1 min-w-0 rounded-lg border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-2.5 py-1.5 text-xs text-[var(--miro-ink)] placeholder:text-[var(--miro-steel)] outline-none focus:border-[var(--miro-blue)]"
                />
                <button
                  type="button"
                  onClick={handleApplyCustomOrigin}
                  className="rounded-lg bg-[var(--miro-blue)] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--miro-blue-pressed)] cursor-pointer"
                >
                  {t('landing.setOrigin')}
                </button>
              </div>
              <div className="mt-1 max-h-52 overflow-y-auto space-y-0.5">
                <button
                  type="button"
                  role="option"
                  aria-selected={selectedOrigin === ''}
                  onClick={() => {
                    setSelectedOrigin('')
                    setOriginMenuOpen(false)
                  }}
                  className={`w-full rounded-xl px-3 py-1.5 text-left text-xs font-medium transition cursor-pointer ${
                    selectedOrigin === ''
                      ? 'bg-[var(--miro-surface-featured)] text-[var(--miro-blue)] font-semibold'
                      : 'text-[var(--miro-ink)] hover:bg-[var(--miro-surface)]'
                  }`}
                >
                  {t('landing.anywhereOption')}
                </button>
                {PRESET_ORIGINS.map((city) => (
                  <button
                    key={city}
                    type="button"
                    role="option"
                    aria-selected={selectedOrigin === city}
                    onClick={() => {
                      setSelectedOrigin(city)
                      setOriginMenuOpen(false)
                    }}
                    className={`w-full rounded-xl px-3 py-1.5 text-left text-xs font-medium transition cursor-pointer ${
                      selectedOrigin === city
                        ? 'bg-[var(--miro-surface-featured)] text-[var(--miro-blue)] font-semibold'
                        : 'text-[var(--miro-ink)] hover:bg-[var(--miro-surface)]'
                    }`}
                  >
                    {city}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Search / Reply Input + Click-Triggered Quick Suggestions */}
        <div ref={searchBoxContainerRef} className="relative mt-5 w-full">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void sendMessage()
            }}
          >
            <div className="flex items-center gap-2 rounded-2xl border-2 border-[var(--miro-blue)] bg-[var(--miro-canvas)] p-2 pl-4 sm:pl-5 shadow-[0_12px_32px_-4px_rgba(5,0,56,0.1)] focus-within:ring-4 focus-within:ring-[var(--miro-blue)]/15 transition">
              <input
                ref={inputRef}
                type="text"
                value={inputText}
                disabled={isChatStreaming}
                onFocus={() => {
                  if (!isDialogueOpen) {
                    setSuggestionsOpen(true)
                  }
                }}
                onClick={() => {
                  if (!isDialogueOpen) {
                    setSuggestionsOpen(true)
                  }
                }}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={
                  isDialogueOpen
                    ? t('landing.replyPlaceholder')
                    : t('landing.inputPlaceholder')
                }
                aria-label={
                  isDialogueOpen
                    ? t('landing.replyAria')
                    : t('landing.inputPlaceholder')
                }
                className="flex-1 min-w-0 bg-transparent py-2.5 text-sm sm:text-base text-[var(--miro-ink)] placeholder:text-[var(--miro-steel)] outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={isChatStreaming}
                aria-label={t('landing.searchAria')}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--miro-blue)] hover:bg-[var(--miro-blue-pressed)] disabled:opacity-60 active:scale-[0.98] text-white shadow-xs transition cursor-pointer"
              >
                {isChatStreaming ? (
                  <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" />
                ) : (
                  <Search className="h-5 w-5" />
                )}
              </button>
            </div>
          </form>

          {/* Quick Prompt Suggestions: only visible when clicking/focusing the input before dialogue starts */}
          {suggestionsOpen && !isDialogueOpen && (
            <div
              role="region"
              aria-label={t('landing.suggestedPromptsLabel')}
              className="absolute left-0 right-0 top-[calc(100%+10px)] z-20 rounded-2xl border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] shadow-xl overflow-hidden text-left divide-y divide-[var(--miro-hairline-soft)]"
            >
              {quickSuggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void sendMessage(suggestion)}
                  className="w-full flex items-center gap-3.5 px-5 py-3.5 text-sm sm:text-[15px] font-medium text-[var(--miro-ink)] hover:bg-[var(--miro-surface)] active:bg-[var(--miro-surface-featured)] transition-colors cursor-pointer"
                >
                  <FourPointSparkle className="h-4 w-4 shrink-0 text-[var(--miro-blue)]" />
                  <span className="truncate">{suggestion}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Inline Dialogue Thread directly below the search bar (keeps user on the same page) */}
        {isDialogueOpen && (
          <div className="w-full mt-5 space-y-3 text-left animate-in fade-in slide-in-from-bottom-2 duration-200">
            {/* Live Extracted Slot Chips */}
            {chatSlots && slotChips.length > 0 && (
              <div
                ref={slotsContainerRef}
                className="flex flex-wrap items-center gap-2"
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

            {/* Messages Feed */}
            <div
              ref={chatFeedRef}
              className="flex flex-col gap-2.5 max-h-[44vh] overflow-y-auto pr-1"
            >
              {chatHistory.map((item, idx) => (
                <div
                  key={`${item.created_at}_${idx}`}
                  className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    item.role === 'user'
                      ? 'self-end rounded-br-sm bg-[var(--miro-primary)] text-[var(--miro-on-primary)] shadow-2xs'
                      : 'self-start rounded-bl-sm bg-[var(--miro-canvas)] border border-[var(--miro-hairline)] text-[var(--miro-ink)] shadow-xs'
                  }`}
                >
                  {item.content}
                </div>
              ))}

              {isChatStreaming && (
                <div className="self-start inline-flex items-center gap-2.5 rounded-full border border-[var(--miro-blue)]/30 bg-[var(--miro-surface-featured)] px-4 py-2 text-xs font-medium text-[var(--miro-blue)]">
                  <span className="h-2 w-2 rounded-full bg-[var(--miro-blue)] animate-pulse motion-reduce:animate-none" />
                  <span>{t('landing.understandingRequest')}</span>
                </div>
              )}

              {!isChatStreaming && chatItineraryReady && latestItinerary && (
                <div
                  ref={readyBarRef}
                  className="self-start w-full rounded-2xl border border-[var(--miro-teal)]/40 bg-[var(--miro-teal-light)] p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div
                      ref={readyBadgeRef}
                      className="inline-block rounded-full bg-[var(--miro-success)] px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white"
                    >
                      {t('landing.itineraryReady')}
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
                      {t('common.daysCount', {
                        count: latestItinerary.days.length,
                      })}{' '}
                      ·{' '}
                      {t('common.estBudget', {
                        amount: latestItinerary.estimated_budget.toFixed(0),
                      })}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleOpenBoardFromReadyBar}
                  >
                    {t('landing.viewFullBoardMap')}
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
