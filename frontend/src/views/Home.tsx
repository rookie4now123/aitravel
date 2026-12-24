import { useMemo, useState } from 'react'
import AiLandingScreen from '../components/plan/AiLandingScreen'
import { applySseProgressEvent } from '../components/plan/SseProgressPanel'
import type { SseStepItem } from '../components/plan/SseProgressPanel'
import { formatGuestMemoriesForApi } from '../services/api'
import type { MiniBarExpansionOrigin } from '../utils/motion'
import type { ThemeMode } from '../utils/theme'
import type {
  AgentRunMetrics,
  GuestMemoryItem,
  Itinerary,
  SseProgressEvent,
} from '../types'
import { isGenerationProgressStage } from '../utils/generationStages'

type Props = {
  activeUserId: string | null
  guestMemories: GuestMemoryItem[]
  chatSessionId: string | null
  latestItinerary: Itinerary | null
  homeResetSignal?: number
  themeMode?: ThemeMode
  onChangeThemeMode?: (mode: ThemeMode) => void
  onShowHistory?: () => void
  onShowMemory?: () => void
  onRegisterCancel?: (cancelFn: (() => void) | null) => void
  onGenerationStart?: () => void
  onGenerationCompleted?: (
    itinerary: Itinerary,
    metrics?: AgentRunMetrics | null,
  ) => void
  onGenerationAborted?: () => void
  onSseStepsChange?: React.Dispatch<React.SetStateAction<SseStepItem[]>>
  onSseStatusTextChange?: (text: string) => void
  onLastMetricsChange?: (metrics: AgentRunMetrics | null) => void
  onGenerationError?: (msg: string) => void
  onSessionStateChange?: (active: boolean) => void
  onChatSessionChange: (sessionId: string | null) => void
  onResetTrip?: () => void
  onGenerated: (
    itinerary: Itinerary,
    metrics?: AgentRunMetrics | null,
    openResultPage?: boolean,
  ) => void
  onOpenResult: (transitionOrigin?: MiniBarExpansionOrigin) => void
}

export default function Home({
  activeUserId,
  guestMemories,
  chatSessionId,
  latestItinerary,
  homeResetSignal,
  themeMode,
  onChangeThemeMode,
  onShowHistory,
  onShowMemory,
  onRegisterCancel,
  onGenerationStart,
  onGenerationCompleted,
  onGenerationAborted,
  onSseStepsChange,
  onSseStatusTextChange,
  onLastMetricsChange,
  onGenerationError,
  onSessionStateChange,
  onChatSessionChange,
  onResetTrip,
  onGenerated,
  onOpenResult,
}: Props) {
  const [, setLocalSseSteps] = useState<SseStepItem[]>([])
  const [, setLocalSseStatusText] = useState('')
  const [, setLocalLastMetrics] = useState<AgentRunMetrics | null>(null)

  const updateSseSteps: React.Dispatch<React.SetStateAction<SseStepItem[]>> =
    onSseStepsChange ?? setLocalSseSteps
  const updateSseStatusText = onSseStatusTextChange ?? setLocalSseStatusText
  const updateLastMetrics = onLastMetricsChange ?? setLocalLastMetrics

  const guestMemoryStrings = useMemo(
    () => formatGuestMemoriesForApi(guestMemories),
    [guestMemories],
  )

  function resetProgress() {
    updateSseSteps([])
    updateSseStatusText('Streaming live SSE agent progress...')
    updateLastMetrics(null)
  }

  function handleProgressEvent(ev: SseProgressEvent) {
    updateSseSteps((prev) => applySseProgressEvent(prev, ev))
    if (isGenerationProgressStage(ev.stage)) {
      onGenerationStart?.()
    }
  }

  function handleProgressFinished(metrics?: AgentRunMetrics | null) {
    updateSseSteps((prev) =>
      prev.map((item) =>
        item.status === 'running' ? { ...item, status: 'done' } : item,
      ),
    )
    if (metrics) {
      updateLastMetrics(metrics)
      updateSseStatusText(
        `Completed in ${(metrics.total_duration_ms / 1000).toFixed(1)}s · ${metrics.total_tokens.toLocaleString()} tokens · $${metrics.estimated_cost_usd.toFixed(5)}`,
      )
    } else {
      updateSseStatusText('Completed')
    }
  }

  function handleProgressError(msg: string) {
    updateSseSteps((prev) =>
      prev.map((item) =>
        item.status === 'running' ? { ...item, status: 'warn' } : item,
      ),
    )
    updateSseStatusText(msg)
    onGenerationError?.(msg)
  }

  return (
    <AiLandingScreen
      activeUserId={activeUserId}
      guestMemoryStrings={guestMemoryStrings}
      chatSessionId={chatSessionId}
      latestItinerary={latestItinerary}
      homeResetSignal={homeResetSignal}
      themeMode={themeMode}
      onChangeThemeMode={onChangeThemeMode}
      onShowHistory={onShowHistory}
      onShowMemory={onShowMemory}
      onChatSessionChange={onChatSessionChange}
      onResetTrip={onResetTrip}
      onGenerated={onGenerated}
      onOpenResult={onOpenResult}
      onResetProgress={resetProgress}
      onProgressEvent={handleProgressEvent}
      onMetricsReceived={updateLastMetrics}
      onProgressFinished={handleProgressFinished}
      onProgressError={handleProgressError}
      onRegisterCancel={onRegisterCancel}
      onGenerationCompleted={onGenerationCompleted}
      onGenerationAborted={onGenerationAborted}
      onSessionStateChange={onSessionStateChange}
    />
  )
}
