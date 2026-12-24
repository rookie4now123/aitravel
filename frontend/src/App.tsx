import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import './i18n'
import AppHeader from './components/layout/AppHeader'
import type { PageView } from './components/layout/AppHeader'
import type { SseStepItem } from './components/plan/SseProgressPanel'
import {
  getTripDetail,
  listUserMemories,
  readGuestMemories,
  readStoredUserId,
  writeGuestMemories,
  writeStoredUserId,
} from './services/api'
import type { AgentRunMetrics, GuestMemoryItem, Itinerary } from './types'
import {
  runCardExpansionTransition,
  runDirectionalPaneTransition,
  runMiniBarExpansionTransition,
} from './utils/motion'
import type { MiniBarExpansionOrigin } from './utils/motion'
import { applyThemeMode, readStoredThemeMode } from './utils/theme'
import type { ThemeMode } from './utils/theme'
import type { OpenTripOptions } from './views/History'
import Home from './views/Home'

const History = lazy(() => import('./views/History'))
const GeneratingView = lazy(() => import('./views/GeneratingView'))
const MemoryMetrics = lazy(() => import('./views/MemoryMetrics'))
const Result = lazy(() => import('./views/Result'))

function ViewLoadingFallback() {
  return (
    <div
      role="status"
      aria-label="Loading view"
      className="min-h-[320px] w-full animate-pulse rounded-2xl border border-[var(--miro-hairline)] bg-[var(--miro-surface)]"
    />
  )
}

type RouteState = {
  view: PageView
  tripId: string | null
}

const viewValues: PageView[] = ['home', 'result', 'history', 'memory']
const CHAT_SESSION_STORAGE_KEY = 'ai_travel_chat_session_id'
const canUseBrowser = typeof window !== 'undefined'

export function parsePageView(raw: string | null | undefined): PageView {
  return viewValues.includes(raw as PageView) ? (raw as PageView) : 'home'
}

function readRouteState(): RouteState {
  if (!canUseBrowser) {
    return { view: 'home', tripId: null }
  }

  const params = new URLSearchParams(window.location.search)
  return {
    view: parsePageView(params.get('view')),
    tripId: params.get('trip_id'),
  }
}

function writeRouteState(
  view: PageView,
  tripId?: string | null,
  replace = false,
) {
  if (!canUseBrowser) {
    return
  }

  const url = new URL(window.location.href)

  if (view === 'home') {
    url.searchParams.delete('view')
    url.searchParams.delete('trip_id')
  } else {
    url.searchParams.set('view', view)
    if (view === 'result' && tripId) {
      url.searchParams.set('trip_id', tripId)
    } else {
      url.searchParams.delete('trip_id')
    }
  }
  url.hash = ''

  const isSameUrl =
    url.pathname === window.location.pathname &&
    url.search === window.location.search

  if (replace || isSameUrl) {
    window.history.replaceState({}, '', url)
  } else {
    window.history.pushState({}, '', url)
  }
}

function cacheItinerary(itinerary: Itinerary) {
  if (!canUseBrowser) {
    return
  }

  try {
    sessionStorage.setItem(
      `trip:${itinerary.trip_id}`,
      JSON.stringify(itinerary),
    )
  } catch (error) {
    console.warn('Unable to cache itinerary in sessionStorage', error)
  }
}

function readCachedItinerary(tripId: string): Itinerary | null {
  if (!canUseBrowser) {
    return null
  }

  try {
    const cached = sessionStorage.getItem(`trip:${tripId}`)
    return cached ? (JSON.parse(cached) as Itinerary) : null
  } catch (error) {
    console.warn('Unable to read cached itinerary from sessionStorage', error)
    return null
  }
}

function readStoredChatSessionId(): string | null {
  if (!canUseBrowser) {
    return null
  }
  try {
    return sessionStorage.getItem(CHAT_SESSION_STORAGE_KEY)
  } catch {
    return null
  }
}

function writeStoredChatSessionId(sessionId: string | null) {
  if (!canUseBrowser) {
    return
  }
  try {
    if (sessionId) {
      sessionStorage.setItem(CHAT_SESSION_STORAGE_KEY, sessionId)
    } else {
      sessionStorage.removeItem(CHAT_SESSION_STORAGE_KEY)
    }
  } catch {
    // Ignore storage quota / privacy errors
  }
}

type AppProps = {
  initialView?: PageView
  initialTripId?: string | null
  onRouteChange?: (
    view: PageView,
    tripId?: string | null,
    replace?: boolean,
  ) => void
}

function App({
  initialView = 'home',
  initialTripId = null,
  onRouteChange,
}: AppProps) {
  const { t } = useTranslation()
  const [currentView, setCurrentView] = useState<PageView>(initialView)
  const [routeTripId, setRouteTripId] = useState<string | null>(initialTripId)
  const [latestItinerary, setLatestItinerary] = useState<Itinerary | null>(null)
  const [isItineraryDirty, setIsItineraryDirty] = useState(false)
  const [latestRunMetrics, setLatestRunMetrics] =
    useState<AgentRunMetrics | null>(null)
  const [resultAccentClass, setResultAccentClass] = useState<string | null>(
    null,
  )
  const [chatSessionId, setChatSessionId] = useState<string | null>(null)
  const [sseSteps, setSseSteps] = useState<SseStepItem[]>([])
  const [sseStatusText, setSseStatusText] = useState('')
  const [lastMetrics, setLastMetrics] = useState<AgentRunMetrics | null>(null)
  const [isGeneratingPage, setIsGeneratingPage] = useState(false)
  const [completedGeneration, setCompletedGeneration] = useState<{
    itinerary: Itinerary
    metrics?: AgentRunMetrics | null
  } | null>(null)
  const [generationError, setGenerationError] = useState<string | null>(null)
  const [homeResetSignal, setHomeResetSignal] = useState(0)
  const [routeLoading, setRouteLoading] = useState(false)
  const [routeError, setRouteError] = useState('')

  const [activeUserId, setActiveUserId] = useState<string | null>(null)
  const [guestMemories, setGuestMemories] = useState<GuestMemoryItem[]>([])
  const [memberMemoryCount, setMemberMemoryCount] = useState(0)
  const [themeMode, setThemeMode] = useState<ThemeMode>('auto')

  const viewPaneRef = useRef<HTMLDivElement | null>(null)
  const cancelGenerationRef = useRef<(() => void) | null>(null)
  const onRouteChangeRef = useRef(onRouteChange)
  onRouteChangeRef.current = onRouteChange
  const isGeneratingPageRef = useRef(false)
  isGeneratingPageRef.current = isGeneratingPage
  const currentViewRef = useRef<PageView>(initialView)
  currentViewRef.current = currentView
  const routeTripIdRef = useRef<string | null>(initialTripId)
  routeTripIdRef.current = routeTripId

  function getViewDirection(from: PageView, to: PageView): -1 | 0 | 1 {
    if (from === to) {
      return 0
    }
    return viewValues.indexOf(to) > viewValues.indexOf(from) ? 1 : -1
  }

  function transitionToView(
    nextView: PageView,
    updateState: () => void,
    options?: { resetScroll?: boolean },
  ) {
    const dir = getViewDirection(currentViewRef.current, nextView)
    const shouldResetScroll =
      options?.resetScroll ?? currentViewRef.current !== nextView
    runDirectionalPaneTransition({
      direction: dir,
      target: 'view',
      paneElement: viewPaneRef.current,
      resetScroll: shouldResetScroll,
      update: updateState,
    })
  }

  // Hydrate browser-local identity, guest memories, chat session & theme on mount
  useEffect(() => {
    setActiveUserId(readStoredUserId())
    setGuestMemories(readGuestMemories())
    setChatSessionId(readStoredChatSessionId())
    const initialMode = readStoredThemeMode()
    setThemeMode(initialMode)
    applyThemeMode(initialMode)
  }, [])

  // Re-apply theme if system color scheme changes while set to "auto"
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const handleChange = () => {
      if (themeMode === 'auto') {
        applyThemeMode('auto')
      }
    }
    mq.addEventListener('change', handleChange)
    return () => mq.removeEventListener('change', handleChange)
  }, [themeMode])

  function handleChangeThemeMode(mode: ThemeMode) {
    setThemeMode(mode)
    applyThemeMode(mode)
  }

  // Keep member memory count fresh for header pill
  useEffect(() => {
    if (!activeUserId) {
      setMemberMemoryCount(0)
      return
    }
    let cancelled = false
    async function syncCount() {
      try {
        const res = await listUserMemories(activeUserId as string)
        if (!cancelled) {
          setMemberMemoryCount(res.total)
        }
      } catch {
        // Ignore network errors when backend is offline
      }
    }
    void syncCount()
    return () => {
      cancelled = true
    }
  }, [activeUserId, latestItinerary?.trip_id])

  function handleChatSessionChange(sessionId: string | null) {
    setChatSessionId(sessionId)
    writeStoredChatSessionId(sessionId)
  }

  const handleRegisterCancel = useCallback((cancelFn: (() => void) | null) => {
    cancelGenerationRef.current = cancelFn
  }, [])

  const handleGenerationStart = useCallback(() => {
    setCompletedGeneration(null)
    setGenerationError(null)
    setIsGeneratingPage(true)
  }, [])

  const handleGenerationCompleted = useCallback(
    (itinerary: Itinerary, metrics?: AgentRunMetrics | null) => {
      cacheItinerary(itinerary)
      setResultAccentClass(null)
      setLatestItinerary(itinerary)
      setIsItineraryDirty(true)
      if (metrics !== undefined) {
        setLatestRunMetrics(metrics)
      }
      setCompletedGeneration({ itinerary, metrics })
    },
    [],
  )

  const handleGenerationAborted = useCallback(() => {
    setIsGeneratingPage(false)
    setCompletedGeneration(null)
    setGenerationError(null)
  }, [])

  const handleGenerationError = useCallback((msg: string) => {
    if (isGeneratingPageRef.current && msg !== 'Generation stopped by user.') {
      setGenerationError(msg)
    }
  }, [])

  const handleBackToChatFromGenerating = useCallback(() => {
    setIsGeneratingPage(false)
    setCompletedGeneration(null)
    setGenerationError(null)
  }, [])

  const commitRoute = useCallback(
    (view: PageView, tripId?: string | null, replace = false) => {
      if (onRouteChangeRef.current) {
        onRouteChangeRef.current(view, tripId ?? null, replace)
      } else {
        writeRouteState(view, tripId, replace)
      }
    },
    [],
  )

  function showHome() {
    transitionToView('home', () => {
      setCurrentView('home')
      setRouteTripId(null)
      setRouteError('')
      commitRoute('home')
    })
  }

  function clearActiveTripState() {
    if (cancelGenerationRef.current) {
      cancelGenerationRef.current()
    }
    setIsGeneratingPage(false)
    setCompletedGeneration(null)
    setGenerationError(null)
    setSseSteps([])
    setSseStatusText('')
    setLastMetrics(null)
    handleChatSessionChange(null)
    setLatestItinerary(null)
    setIsItineraryDirty(false)
    setLatestRunMetrics(null)
    setResultAccentClass(null)
  }

  function startNewTrip() {
    clearActiveTripState()
    setHomeResetSignal((n) => n + 1)
    showHome()
  }

  function showHistory() {
    transitionToView('history', () => {
      setCurrentView('history')
      setRouteTripId(null)
      setRouteError('')
      commitRoute('history')
    })
  }

  function showMemoryMetrics() {
    transitionToView('memory', () => {
      setCurrentView('memory')
      setRouteTripId(null)
      setRouteError('')
      commitRoute('memory')
    })
  }

  function showResult(
    itinerary: Itinerary,
    options?: { transitionOrigin?: MiniBarExpansionOrigin },
  ) {
    cacheItinerary(itinerary)
    const updateState = () => {
      setLatestItinerary(itinerary)
      setCurrentView('result')
      setRouteTripId(itinerary.trip_id)
      setRouteError('')
      commitRoute('result', itinerary.trip_id)
    }

    if (options?.transitionOrigin) {
      runMiniBarExpansionTransition({
        origin: options.transitionOrigin,
        paneElement: viewPaneRef.current,
        update: updateState,
      })
      return
    }

    transitionToView('result', updateState)
  }

  function handleGenerated(
    itinerary: Itinerary,
    metrics?: AgentRunMetrics | null,
    openResultPage = false,
  ) {
    cacheItinerary(itinerary)
    setResultAccentClass(null)
    setLatestItinerary(itinerary)
    setIsItineraryDirty(true)
    if (metrics !== undefined) {
      setLatestRunMetrics(metrics)
    }
    if (openResultPage) {
      showResult(itinerary)
    }
  }

  function openTrip(itinerary: Itinerary, options?: OpenTripOptions) {
    cacheItinerary(itinerary)
    runCardExpansionTransition({
      origin: options?.transitionOrigin,
      paneElement: viewPaneRef.current,
      update: () => {
        setLatestRunMetrics(null)
        setIsItineraryDirty(false)
        setResultAccentClass(options?.accentClass ?? null)
        setLatestItinerary(itinerary)
        setCurrentView('result')
        setRouteTripId(itinerary.trip_id)
        setRouteError('')
        commitRoute('result', itinerary.trip_id)
      },
    })
  }

  function updateCurrentItinerary(itinerary: Itinerary) {
    cacheItinerary(itinerary)
    setIsItineraryDirty(true)
    setLatestItinerary(itinerary)
    setRouteTripId(itinerary.trip_id)
    setRouteError('')
    if (currentViewRef.current === 'result') {
      commitRoute('result', itinerary.trip_id, true)
    } else {
      showResult(itinerary)
    }
  }

  function handleSwitchAccount(userId: string | null) {
    writeStoredUserId(userId)
    setActiveUserId(userId)
  }

  function handleUpdateGuestMemories(items: GuestMemoryItem[]) {
    const saved = writeGuestMemories(items)
    setGuestMemories(saved)
  }

  const hasExternalRouter = Boolean(onRouteChange)

  useEffect(() => {
    if (!hasExternalRouter) {
      return
    }
    if (
      initialView === currentViewRef.current &&
      initialTripId === routeTripIdRef.current
    ) {
      return
    }
    transitionToView(
      initialView,
      () => {
        setCurrentView(initialView)
        setRouteTripId(initialTripId)
        setRouteError('')
      },
      { resetScroll: false },
    )
  }, [hasExternalRouter, initialTripId, initialView])

  useEffect(() => {
    if (hasExternalRouter) {
      return
    }
    const initial = readRouteState()
    if (initial.view !== currentViewRef.current) {
      setCurrentView(initial.view)
    }
    if (initial.tripId !== routeTripIdRef.current) {
      setRouteTripId(initial.tripId)
    }
    setRouteError('')

    function handlePopState() {
      const nextRoute = readRouteState()
      transitionToView(
        nextRoute.view,
        () => {
          setCurrentView(nextRoute.view)
          setRouteTripId(nextRoute.tripId)
          setRouteError('')
        },
        { resetScroll: false },
      )
    }

    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [hasExternalRouter])

  useEffect(() => {
    if (currentView !== 'result' || !routeTripId) {
      return
    }

    if (latestItinerary?.trip_id === routeTripId) {
      return
    }

    const tripId = routeTripId
    const cached = readCachedItinerary(tripId)
    if (cached) {
      setLatestItinerary(cached)
    }

    let cancelled = false
    async function loadRouteTrip() {
      setRouteLoading(true)
      setRouteError('')
      try {
        const response = await getTripDetail(tripId)
        if (!cancelled) {
          setLatestItinerary(response.itinerary)
          setIsItineraryDirty(false)
          cacheItinerary(response.itinerary)
        }
      } catch (error) {
        console.error(error)
        if (!cancelled && !cached) {
          setLatestItinerary(null)
          setRouteError(
            'Unable to load this itinerary from link; please open the saved trip from Saved Trips.',
          )
        }
      } finally {
        if (!cancelled) {
          setRouteLoading(false)
        }
      }
    }

    void loadRouteTrip()
    return () => {
      cancelled = true
    }
  }, [currentView, latestItinerary?.trip_id, routeTripId])

  const activeMemCount = activeUserId ? memberMemoryCount : guestMemories.length
  const isLandingOnly = currentView === 'home'

  return (
    <div className="min-h-screen flex flex-col bg-[var(--miro-canvas)] text-[var(--miro-ink)]">
      {!isLandingOnly && (
        <AppHeader
          currentView={currentView}
          hasTrip={Boolean(latestItinerary || routeTripId)}
          tripLabel={latestItinerary?.destination}
          activeUserId={activeUserId}
          activeMemCount={activeMemCount}
          isDirty={isItineraryDirty}
          themeMode={themeMode}
          onChangeThemeMode={handleChangeThemeMode}
          onShowHome={showHome}
          onPlanNewTrip={startNewTrip}
          onShowResult={() => {
            if (latestItinerary) {
              showResult(latestItinerary)
            }
          }}
          onShowHistory={showHistory}
          onShowMemory={showMemoryMetrics}
        />
      )}

      <main
        className={
          isLandingOnly
            ? 'flex-1 w-full'
            : 'flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-8 pt-6 pb-16 overflow-x-clip'
        }
      >
        <div
          ref={viewPaneRef}
          className={isLandingOnly ? 'w-full' : 'miro-tab-pane'}
        >
          {currentView === 'home' && isGeneratingPage && (
            <Suspense fallback={<ViewLoadingFallback />}>
              <GeneratingView
                steps={sseSteps}
                statusText={sseStatusText}
                metrics={lastMetrics}
                completedItinerary={completedGeneration?.itinerary ?? null}
                errorMessage={generationError}
                onCancel={() => {
                  if (cancelGenerationRef.current) {
                    cancelGenerationRef.current()
                  } else {
                    handleBackToChatFromGenerating()
                  }
                }}
                onBackToChat={handleBackToChatFromGenerating}
                onCompleteJump={(itinerary) => {
                  setIsGeneratingPage(false)
                  setCompletedGeneration(null)
                  setGenerationError(null)
                  showResult(itinerary)
                }}
              />
            </Suspense>
          )}

          {currentView === 'home' && (
            <div className={isGeneratingPage ? 'hidden' : undefined}>
              <Home
                activeUserId={activeUserId}
                guestMemories={guestMemories}
                chatSessionId={chatSessionId}
                latestItinerary={latestItinerary}
                homeResetSignal={homeResetSignal}
                themeMode={themeMode}
                onChangeThemeMode={handleChangeThemeMode}
                onShowHistory={showHistory}
                onShowMemory={showMemoryMetrics}
                onRegisterCancel={handleRegisterCancel}
                onGenerationStart={handleGenerationStart}
                onGenerationCompleted={handleGenerationCompleted}
                onGenerationAborted={handleGenerationAborted}
                onSseStepsChange={setSseSteps}
                onSseStatusTextChange={setSseStatusText}
                onLastMetricsChange={setLastMetrics}
                onGenerationError={handleGenerationError}
                onChatSessionChange={handleChatSessionChange}
                onResetTrip={clearActiveTripState}
                onGenerated={handleGenerated}
                onOpenResult={(transitionOrigin) => {
                  if (latestItinerary) {
                    showResult(latestItinerary, { transitionOrigin })
                  }
                }}
              />
            </div>
          )}

          {currentView === 'result' && routeLoading && (
            <div className="mb-4 rounded-xl border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-4 py-3 text-sm text-[var(--miro-slate)]">
              {t('result.loadingFromLink')}
            </div>
          )}
          {currentView === 'result' && routeError && (
            <div className="mb-4 rounded-xl border border-[var(--miro-red-border)] bg-[var(--miro-red-bg)] px-4 py-3 text-sm text-[var(--miro-red-ink)]">
              {routeError}
            </div>
          )}
          {currentView === 'result' && (
            <Suspense fallback={<ViewLoadingFallback />}>
              <Result
                itinerary={latestItinerary}
                activeUserId={activeUserId}
                guestMemories={guestMemories}
                latestRunMetrics={latestRunMetrics}
                accentBarClass={resultAccentClass}
                isDirty={isItineraryDirty}
                onBackHome={showHome}
                onViewHistory={showHistory}
                onUpdated={updateCurrentItinerary}
                onSaved={() => setIsItineraryDirty(false)}
              />
            </Suspense>
          )}

          {currentView === 'history' && (
            <Suspense fallback={<ViewLoadingFallback />}>
              <History
                active
                activeUserId={activeUserId}
                onOpenTrip={openTrip}
              />
            </Suspense>
          )}

          {currentView === 'memory' && (
            <Suspense fallback={<ViewLoadingFallback />}>
              <MemoryMetrics
                active
                activeUserId={activeUserId}
                guestMemories={guestMemories}
                onSwitchAccount={handleSwitchAccount}
                onUpdateGuestMemories={handleUpdateGuestMemories}
                onMemberMemoryCountChange={setMemberMemoryCount}
              />
            </Suspense>
          )}
        </div>
      </main>

      {/* Miro-style Dark Multi-Column Footer (hidden on clean AI landing page) */}
      {!isLandingOnly && (
        <footer className="bg-[var(--miro-footer-bg)] text-white border-t border-white/10">
          <div className="max-w-[1280px] mx-auto px-4 sm:px-8 py-14">
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-8 pb-12 border-b border-white/10">
              <div className="col-span-2 lg:col-span-2 space-y-4">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#ffd02f] text-[#1c1c1e] font-semibold">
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
                  <span className="text-lg font-semibold tracking-tight text-white">
                    ai.travel
                  </span>
                </div>
                <p className="text-sm text-[#a5a8b5] max-w-sm leading-relaxed">
                  {t('nav.footerTagline')}
                </p>
                <div className="flex flex-wrap gap-2">
                  <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-white/90">
                    5 Live Agent Tools
                  </span>
                  <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-white/90">
                    Critic Verified
                  </span>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="text-sm font-medium text-white">
                  {t('nav.workspace')}
                </div>
                <ul className="space-y-1.5 text-sm text-[#a5a8b5]">
                  <li>
                    <button
                      type="button"
                      onClick={startNewTrip}
                      className="hover:text-white transition cursor-pointer"
                    >
                      {t('nav.planNewTrip')}
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={showHistory}
                      className="hover:text-white transition cursor-pointer"
                    >
                      {t('nav.savedTrips')}
                    </button>
                  </li>
                  {latestItinerary && (
                    <li>
                      <button
                        type="button"
                        onClick={() => showResult(latestItinerary)}
                        className="hover:text-white transition cursor-pointer"
                      >
                        {t('nav.tripBoard')}
                      </button>
                    </li>
                  )}
                </ul>
              </div>

              <div className="space-y-2.5">
                <div className="text-sm font-medium text-white">
                  Intelligence
                </div>
                <ul className="space-y-1.5 text-sm text-[#a5a8b5]">
                  <li>
                    <button
                      type="button"
                      onClick={showMemoryMetrics}
                      className="hover:text-white transition cursor-pointer"
                    >
                      Travel Preferences
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={showMemoryMetrics}
                      className="hover:text-white transition cursor-pointer"
                    >
                      Agent Observability
                    </button>
                  </li>
                  <li>
                    <span className="text-[#8e91a0]">OpenStreetMap Routes</span>
                  </li>
                </ul>
              </div>

              <div className="space-y-2.5">
                <div className="text-sm font-medium text-white">
                  Export &amp; Sync
                </div>
                <ul className="space-y-1.5 text-sm text-[#a5a8b5]">
                  <li>PDF Printable Dossier</li>
                  <li>Markdown Itinerary</li>
                  <li>Visitor &amp; SQLite Memory</li>
                </ul>
              </div>
            </div>

            <div className="pt-8 flex flex-wrap items-center justify-between gap-4 text-xs text-[#a5a8b5]">
              <span>ai.travel · Visual Multi-City Trip Workspace</span>
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-white/90">
                  <span className="h-2 w-2 rounded-full bg-[#00b473]" />
                  Real-Time SSE Stream
                </span>
                <span>© {new Date().getFullYear()} ai.travel</span>
              </div>
            </div>
          </div>
        </footer>
      )}
    </div>
  )
}

export default App
