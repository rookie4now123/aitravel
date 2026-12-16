import { memo, useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'

const PRESET_ORIGINS = [
  'Ostrava',
  'Warsaw',
  'Prague',
  'London',
  'Paris',
  'New York',
  'Tokyo',
]

type Props = {
  selectedOrigin: string
  onSelectOrigin: (origin: string) => void
}

const OriginSelector = memo(function OriginSelector({
  selectedOrigin,
  onSelectOrigin,
}: Props) {
  const { t } = useTranslation()
  const [customOriginInput, setCustomOriginInput] = useState('')
  const [originMenuOpen, setOriginMenuOpen] = useState(false)
  const originDropdownRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!originMenuOpen) {
      return
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (
        target &&
        originDropdownRef.current &&
        !originDropdownRef.current.contains(target)
      ) {
        setOriginMenuOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOriginMenuOpen(false)
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [originMenuOpen])

  function handleApplyCustomOrigin() {
    const cleaned = customOriginInput.trim()
    onSelectOrigin(cleaned)
    setCustomOriginInput('')
    setOriginMenuOpen(false)
  }

  return (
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
                onSelectOrigin('')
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
                  onSelectOrigin(city)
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
  )
})

export default OriginSelector
