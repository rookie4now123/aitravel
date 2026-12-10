import { Globe } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { SUPPORTED_LANGUAGES, normalizeLanguageCode } from '../../i18n'

type Props = {
  compact?: boolean
}

export default function LanguageSwitcher({ compact = false }: Props) {
  const { i18n } = useTranslation()
  const activeLang = normalizeLanguageCode(
    i18n.resolvedLanguage || i18n.language,
  )

  return (
    <label className="inline-flex items-center gap-1.5 rounded-full border border-[var(--miro-hairline-strong)] bg-[var(--miro-canvas)] hover:bg-[var(--miro-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--miro-ink)] transition cursor-pointer">
      <Globe className="h-3.5 w-3.5 text-[var(--miro-slate)] shrink-0" />
      <select
        aria-label="Language"
        value={activeLang}
        onChange={(e) => {
          void i18n.changeLanguage(e.target.value)
        }}
        className="bg-transparent text-xs font-medium text-[var(--miro-ink)] outline-none cursor-pointer pr-1"
      >
        {SUPPORTED_LANGUAGES.map((lang) => (
          <option
            key={lang.code}
            value={lang.code}
            className="bg-[var(--miro-canvas)] text-[var(--miro-ink)]"
          >
            {compact ? lang.shortLabel : `${lang.shortLabel} · ${lang.label}`}
          </option>
        ))}
      </select>
    </label>
  )
}
