import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import '../../i18n'
import { getChatSession, streamChatWithAgent } from '../../services/api'
import type {
  AgentChatResponse,
  AgentRunMetrics,
  ChatMessageItem,
  Itinerary,
  SseProgressEvent,
  TripSlots,
} from '../../types'
import { isGenerationProgressStage } from '../../utils/generationStages'
import type { MiniBarExpansionOrigin } from '../../utils/motion'
import type { ThemeMode } from '../../utils/theme'
import LandingDialogueFeed from './LandingDialogueFeed'
import LandingPromptBox from './LandingPromptBox'
import LandingTopBar, {
  LandingAmbientGlows,
  LandingHero,
} from './LandingTopBar'
import OriginSelector from './OriginSelector'

type Props = {
  activeUserId: string | null
  guestMemoryStrings: string[]
  chatSessionId: string | null
  latestItinerary: Itinerary | null
  homeResetSignal?: number
  themeMode?: ThemeMode
  onChangeThemeMode?: (mode: ThemeMode) => void
  onShowHistory?: () => void
  onShowMemory?: () => void
  onChatSessionChange: (sessionId: string | null) => void
  onResetTrip?: () => void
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
  homeResetSignal = 0,
  themeMode,
  onChangeThemeMode,
  onShowHistory,
  onShowMemory,
  onChatSessionChange,
  onResetTrip,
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
  const [selectedOrigin, setSelectedOrigin] = useState('')
  const [resetSignal, setResetSignal] = useState(0)

  const [chatHistory, setChatHistory] = useState<ChatMessageItem[]>([])
  const [chatSlots, setChatSlots] = useState<TripSlots | null>(null)
  const [missingMandatory, setMissingMandatory] = useState<string[]>([])
  const [chatItineraryReady, setChatItineraryReady] = useState(false)
  const [isChatStreaming, setIsChatStreaming] = useState(false)

  const abortControllerRef = useRef<AbortController | null>(null)
  const chatHistoryRef = useRef(chatHistory)
  chatHistoryRef.current = chatHistory
  const isChatStreamingRef = useRef(isChatStreaming)
  isChatStreamingRef.current = isChatStreaming
  const selectedOriginRef = useRef(selectedOrigin)
  selectedOriginRef.current = selectedOrigin

  const isDialogueOpen = chatHistory.length > 0 || isChatStreaming
  const isDialogueOpenRef = useRef(isDialogueOpen)
  isDialogueOpenRef.current = isDialogueOpen

  const latestPropsRef = useRef({
    activeUserId,
    guestMemoryStrings,
    chatSessionId,
    latestItinerary,
    onChatSessionChange,
    onResetTrip,
    onGenerated,
    onResetProgress,
    onProgressEvent,
    onMetricsReceived,
    onProgressFinished,
    onProgressError,
    onGenerationCompleted,
    onGenerationAborted,
  })
  latestPropsRef.current = {
    activeUserId,
    guestMemoryStrings,
    chatSessionId,
    latestItinerary,
    onChatSessionChange,
    onResetTrip,
    onGenerated,
    onResetProgress,
    onProgressEvent,
    onMetricsReceived,
    onProgressFinished,
    onProgressError,
    onGenerationCompleted,
    onGenerationAborted,
  }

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
          latestPropsRef.current.onChatSessionChange(null)
        }
      }
    }
    void restoreChat()
    return () => {
      cancelled = true
    }
  }, [chatSessionId, chatHistory.length, isChatStreaming])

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

  const handleSubmitPrompt = useCallback(
    async (rawInput: string) => {
      const trimmed = rawInput.trim()
      if (!trimmed || isChatStreamingRef.current) {
        return
      }
      const origin = selectedOriginRef.current
      const raw =
        !isDialogueOpenRef.current && origin && !/\bfrom\b/i.test(trimmed)
          ? `From ${origin}: ${trimmed}`
          : trimmed

      const props = latestPropsRef.current
      const optimisticMsg: ChatMessageItem = {
        role: 'user',
        content: raw,
        created_at: new Date().toISOString(),
      }
      setChatHistory((prev) => [...prev, optimisticMsg])
      setIsChatStreaming(true)
      props.onResetProgress()

      const controller = new AbortController()
      abortControllerRef.current = controller
      let streamedMetrics: AgentRunMetrics | null = null
      const streamState: { sawGeneration: boolean } = { sawGeneration: false }

      try {
        const response: AgentChatResponse = await streamChatWithAgent(
          {
            message: raw,
            session_id: props.chatSessionId,
            user_id: props.activeUserId,
            guest_memories: props.activeUserId ? [] : props.guestMemoryStrings,
            current_itinerary:
              !props.chatSessionId && props.latestItinerary
                ? props.latestItinerary
                : undefined,
          },
          {
            onProgress: (ev) => {
              if (isGenerationProgressStage(ev.stage)) {
                streamState.sawGeneration = true
              }
              latestPropsRef.current.onProgressEvent(ev)
            },
            onMetrics: (m) => {
              streamedMetrics = m
              latestPropsRef.current.onMetricsReceived(m)
            },
          },
          controller.signal,
        )

        const currentProps = latestPropsRef.current
        currentProps.onChatSessionChange(response.session_id)
        setChatHistory(response.history)
        setChatSlots(response.extracted_slots)
        setMissingMandatory(response.missing_mandatory)
        currentProps.onProgressFinished(streamedMetrics)

        if (response.itinerary) {
          setChatItineraryReady(true)
          if (streamState.sawGeneration && currentProps.onGenerationCompleted) {
            currentProps.onGenerationCompleted(
              response.itinerary,
              streamedMetrics,
            )
          } else {
            currentProps.onGenerated(response.itinerary, streamedMetrics, false)
          }
          if (response.status === 'itinerary_updated') {
            toast.success(t('landing.itineraryUpdatedToast'))
          } else {
            toast.success(t('landing.itineraryReadyToast'))
          }
        }
      } catch (err) {
        const currentProps = latestPropsRef.current
        if (err instanceof DOMException && err.name === 'AbortError') {
          currentProps.onProgressError('Generation stopped by user.')
          currentProps.onGenerationAborted?.()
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
        currentProps.onProgressError(msg)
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
    },
    [t],
  )

  const handleResetSession = useCallback(() => {
    if (isChatStreamingRef.current) {
      abortControllerRef.current?.abort()
    }
    latestPropsRef.current.onChatSessionChange(null)
    latestPropsRef.current.onResetTrip?.()
    setSelectedOrigin('')
    setChatHistory([])
    setChatSlots(null)
    setMissingMandatory([])
    setChatItineraryReady(false)
    setResetSignal((n) => n + 1)
    latestPropsRef.current.onResetProgress()
  }, [])

  const prevHomeResetRef = useRef(homeResetSignal)
  useEffect(() => {
    if (prevHomeResetRef.current === homeResetSignal) {
      return
    }
    prevHomeResetRef.current = homeResetSignal
    if (isChatStreamingRef.current) {
      abortControllerRef.current?.abort()
    }
    setSelectedOrigin('')
    setChatHistory([])
    setChatSlots(null)
    setMissingMandatory([])
    setChatItineraryReady(false)
    setResetSignal((n) => n + 1)
  }, [homeResetSignal])

  const handleOpenTripBoard = useCallback(() => {
    onOpenResult()
  }, [onOpenResult])

  const submitPrompt = useCallback(
    (raw: string) => {
      void handleSubmitPrompt(raw)
    },
    [handleSubmitPrompt],
  )

  return (
    <section
      aria-label={t('landing.searchAria')}
      className="relative min-h-screen w-full miro-board-grid flex flex-col px-4 sm:px-8 py-6 overflow-x-clip"
    >
      <LandingAmbientGlows />

      <div className="relative z-10 w-full max-w-[920px] mx-auto flex-1 flex flex-col">
        <LandingTopBar
          themeMode={themeMode}
          onChangeThemeMode={onChangeThemeMode}
          onShowHistory={onShowHistory}
          onShowMemory={onShowMemory}
          hasLatestItinerary={Boolean(latestItinerary)}
          isDialogueOpen={isDialogueOpen}
          isChatStreaming={isChatStreaming}
          onOpenTripBoard={handleOpenTripBoard}
          onResetSession={handleResetSession}
        />

        <div
          className={`relative z-10 w-full flex flex-col items-center text-center transition-all duration-300 ${
            isDialogueOpen
              ? 'pt-6 sm:pt-10 pb-8'
              : 'my-auto pt-6 pb-16 sm:pt-4 sm:pb-28'
          }`}
        >
          <LandingHero />

          <OriginSelector
            selectedOrigin={selectedOrigin}
            onSelectOrigin={setSelectedOrigin}
          />

          <LandingPromptBox
            isDialogueOpen={isDialogueOpen}
            isChatStreaming={isChatStreaming}
            resetSignal={resetSignal}
            onSubmitPrompt={submitPrompt}
          />

          {isDialogueOpen && (
            <LandingDialogueFeed
              chatSlots={chatSlots}
              missingMandatory={missingMandatory}
              chatHistory={chatHistory}
              isChatStreaming={isChatStreaming}
              chatItineraryReady={chatItineraryReady}
              latestItinerary={latestItinerary}
              onOpenResult={onOpenResult}
            />
          )}
        </div>
      </div>
    </section>
  )
}
