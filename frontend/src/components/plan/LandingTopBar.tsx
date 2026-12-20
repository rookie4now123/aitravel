import { memo } from 'react'
import { RotateCcw, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { ThemeMode } from '../../utils/theme'
import LanguageSwitcher from '../layout/LanguageSwitcher'
import ThemeDropdown from '../layout/ThemeDropdown'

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

export const LandingAmbientGlows = memo(function LandingAmbientGlows() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <div className="absolute -top-24 left-1/2 -translate-x-1/2 h-72 w-[38rem] rounded-full bg-[#ffd02f]/18 blur-3xl dark:bg-[#ffd02f]/8" />
      <div className="absolute bottom-8 left-[12%] h-56 w-72 rounded-full bg-[#0fbcb0]/14 blur-3xl dark:bg-[#0fbcb0]/8" />
      <div className="absolute top-1/3 right-[10%] h-56 w-72 rounded-full bg-[#4262ff]/12 blur-3xl dark:bg-[#4262ff]/10" />
    </div>
  )
})

export const LandingHero = memo(function LandingHero() {
  const { t } = useTranslation()

  return (
    <>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--miro-surface-featured)] border border-[var(--miro-blue)]/20 px-3.5 py-1 text-xs font-semibold text-[var(--miro-blue)]">
        <Sparkles className="h-3.5 w-3.5" />
        {t('landing.assistantBadge')}
      </span>

      <h1 className="mt-4 text-4xl sm:text-5xl md:text-[58px] font-medium tracking-[-1.5px] leading-[1.06] text-[var(--miro-ink-deep)]">
        {t('landing.headline')}
      </h1>

      <p className="mt-3 text-sm sm:text-base text-[var(--miro-slate)] max-w-2xl leading-relaxed">
        {t('landing.subtitle')}
      </p>
    </>
  )
})

type TopBarProps = {
  themeMode?: ThemeMode
  onChangeThemeMode?: (mode: ThemeMode) => void
  onShowHistory?: () => void
  onShowMemory?: () => void
  hasLatestItinerary: boolean
  isDialogueOpen: boolean
  isChatStreaming: boolean
  onOpenTripBoard: () => void
  onResetSession: () => void
}

const LandingTopBar = memo(function LandingTopBar({
  themeMode,
  onChangeThemeMode,
  onShowHistory,
  onShowMemory,
  hasLatestItinerary,
  isDialogueOpen,
  isChatStreaming,
  onOpenTripBoard,
  onResetSession,
}: TopBarProps) {
  const { t } = useTranslation()

  return (
    <div className="relative z-20 w-full max-w-[920px] mx-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5">
      <div className="flex shrink-0 items-center gap-2.5">
        <BrandMark />
        <span className="whitespace-nowrap text-lg font-semibold tracking-tight text-[var(--miro-ink-deep)] leading-none">
          {t('common.brandName')}
        </span>
        <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full bg-[var(--miro-surface-yellow)] border border-[var(--miro-yellow-deep)]/30 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--miro-yellow-dark)]">
          <Sparkles className="h-3 w-3" />
          {t('common.beta')}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-start sm:justify-end gap-2">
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
        {hasLatestItinerary && (
          <Button
            type="button"
            size="sm"
            variant="blue"
            onClick={onOpenTripBoard}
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
            onClick={onResetSession}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {t('landing.newTrip')}
          </Button>
        )}
      </div>
    </div>
  )
})

export default LandingTopBar
