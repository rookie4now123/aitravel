import { memo, useEffect, useRef, useState } from 'react'
import { Loader2, Search, SendHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'

const PROMPT_GUIDE_REQUIRED = [
  'Destination',
  'Exact dates',
  'Travelers',
  'Budget',
]

const QUICK_SUGGESTIONS = [
  'Trip to Lisbon, May 10–14, 2 people, budget $1800 — watch the sunrise & enjoy sunny coastal views',
  'Weekend in Prague, Jun 12–14, 3 people, budget $1200 — relaxed pace, riverside sunset & cozy cafés',
  'Holiday in Athens, Jul 5–11, 4 people, budget $4200 — chase the sunshine, Acropolis sunset & local street food',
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

type Props = {
  isDialogueOpen: boolean
  isChatStreaming: boolean
  resetSignal: number
  onSubmitPrompt: (rawText: string) => void
}

const LandingPromptBox = memo(function LandingPromptBox({
  isDialogueOpen,
  isChatStreaming,
  resetSignal,
  onSubmitPrompt,
}: Props) {
  const { t } = useTranslation()
  const [inputText, setInputText] = useState('')
  const [suggestionsOpen, setSuggestionsOpen] = useState(false)
  const searchBoxContainerRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const suppressNextFocusOpenRef = useRef(false)

  useEffect(() => {
    if (resetSignal > 0) {
      setInputText('')
      setSuggestionsOpen(false)
    }
  }, [resetSignal])

  useEffect(() => {
    if (!suggestionsOpen) {
      return
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (
        target &&
        searchBoxContainerRef.current &&
        !searchBoxContainerRef.current.contains(target)
      ) {
        setSuggestionsOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSuggestionsOpen(false)
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [suggestionsOpen])

  function handleFillSuggestion(suggestion: string) {
    setInputText(suggestion)
    setSuggestionsOpen(false)
    // Prevent focusing the input after filling a tip from immediately re-opening the dropdown.
    if (document.activeElement !== inputRef.current) {
      suppressNextFocusOpenRef.current = true
    }
    inputRef.current?.focus()
  }

  function handleSubmit(overrideText?: string) {
    const raw = (overrideText ?? inputText).trim()
    if (!raw || isChatStreaming) {
      if (!raw) {
        inputRef.current?.focus()
      }
      return
    }
    setSuggestionsOpen(false)
    setInputText('')
    onSubmitPrompt(raw)
  }

  const translatedRequired = t('landing.promptGuideRequired', {
    returnObjects: true,
  })
  const requiredGuideItems = Array.isArray(translatedRequired)
    ? translatedRequired
    : PROMPT_GUIDE_REQUIRED

  const translatedSuggestions = t('landing.suggestions', {
    returnObjects: true,
  })
  const quickSuggestions = Array.isArray(translatedSuggestions)
    ? translatedSuggestions
    : QUICK_SUGGESTIONS

  return (
    <div ref={searchBoxContainerRef} className="relative mt-5 w-full">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          handleSubmit()
        }}
      >
        <div className="flex items-center gap-2 rounded-2xl border-2 border-[var(--miro-blue)] bg-[var(--miro-canvas)] p-2 pl-4 sm:pl-5 shadow-[0_12px_32px_-4px_rgba(5,0,56,0.1)] focus-within:ring-4 focus-within:ring-[var(--miro-blue)]/15 transition">
          <input
            ref={inputRef}
            type="text"
            value={inputText}
            disabled={isChatStreaming}
            onFocus={() => {
              if (suppressNextFocusOpenRef.current) {
                suppressNextFocusOpenRef.current = false
                return
              }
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

      {suggestionsOpen && !isDialogueOpen && (
        <div
          role="region"
          aria-label={t('landing.suggestedPromptsLabel')}
          className="absolute left-0 right-0 top-[calc(100%+10px)] z-20 max-h-[60vh] overflow-y-auto rounded-2xl border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] shadow-xl text-left divide-y divide-[var(--miro-hairline-soft)]"
        >
          <div
            onMouseDown={(e) => e.preventDefault()}
            className="space-y-2.5 bg-[var(--miro-surface-soft)] px-4 sm:px-5 py-3.5"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--miro-slate)]">
                {t('landing.promptGuideLabel')}
              </span>
              {requiredGuideItems.map((item) => (
                <span
                  key={item}
                  className="inline-flex items-center rounded-full border border-[var(--miro-blue)]/20 bg-[var(--miro-surface-featured)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--miro-blue)]"
                >
                  {item}
                </span>
              ))}
            </div>
            <div className="flex items-start gap-2 text-xs leading-relaxed text-[var(--miro-slate)]">
              <span className="mt-0.5 inline-flex shrink-0 items-center rounded-full border border-[var(--miro-yellow-deep)]/30 bg-[var(--miro-surface-yellow)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--miro-yellow-dark)]">
                {t('landing.promptGuideOptionalBadge')}
              </span>
              <span>{t('landing.promptGuideOptionalHint')}</span>
            </div>
          </div>

          {quickSuggestions.map((suggestion) => (
            <div
              key={suggestion}
              className="flex items-start gap-2 px-3 sm:px-4 py-2.5"
            >
              <button
                type="button"
                title={t('landing.fillSuggestionHint')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleFillSuggestion(suggestion)}
                className="flex-1 min-w-0 flex items-start gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-[var(--miro-surface)] active:bg-[var(--miro-surface-featured)] transition-colors cursor-pointer"
              >
                <FourPointSparkle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--miro-blue)]" />
                <span className="text-sm sm:text-[15px] font-medium leading-snug text-[var(--miro-ink)]">
                  {suggestion}
                </span>
              </button>
              <button
                type="button"
                disabled={isChatStreaming}
                title={t('landing.sendNow')}
                aria-label={t('landing.sendSuggestionAria', { suggestion })}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleSubmit(suggestion)}
                className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--miro-hairline)] bg-[var(--miro-surface)] text-[var(--miro-blue)] hover:bg-[var(--miro-blue)] hover:text-white hover:border-[var(--miro-blue)] active:scale-[0.96] disabled:opacity-60 transition-colors cursor-pointer"
              >
                <SendHorizontal className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
})

export default LandingPromptBox
