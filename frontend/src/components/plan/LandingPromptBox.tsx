import { memo, useEffect, useRef, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'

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
          className="absolute left-0 right-0 top-[calc(100%+10px)] z-20 rounded-2xl border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] shadow-xl overflow-hidden text-left divide-y divide-[var(--miro-hairline-soft)]"
        >
          {quickSuggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleSubmit(suggestion)}
              className="w-full flex items-center gap-3.5 px-5 py-3.5 text-sm sm:text-[15px] font-medium text-[var(--miro-ink)] hover:bg-[var(--miro-surface)] active:bg-[var(--miro-surface-featured)] transition-colors cursor-pointer"
            >
              <FourPointSparkle className="h-4 w-4 shrink-0 text-[var(--miro-blue)]" />
              <span className="truncate">{suggestion}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
})

export default LandingPromptBox
