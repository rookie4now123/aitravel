import { useMemo } from 'react'
import { Globe } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { SUPPORTED_LANGUAGES, normalizeLanguageCode } from '../../i18n'
import type { SupportedLanguageCode } from '../../i18n'
import { HeaderPillDropdown } from './HeaderPillDropdown'
import type { PillOption } from './HeaderPillDropdown'

type Props = {
  compact?: boolean
}

export default function LanguageSwitcher({ compact = false }: Props) {
  const { i18n } = useTranslation()
  const activeLang = normalizeLanguageCode(
    i18n.resolvedLanguage || i18n.language,
  )

  const options = useMemo<PillOption<SupportedLanguageCode>[]>(
    () =>
      SUPPORTED_LANGUAGES.map((lang) => ({
        value: lang.code,
        shortLabel: lang.shortLabel,
        menuLabel: `${lang.shortLabel} · ${lang.label}`,
      })),
    [],
  )

  return (
    <HeaderPillDropdown
      ariaLabel="Language"
      value={activeLang}
      options={options}
      onChange={(lng) => {
        void i18n.changeLanguage(lng)
      }}
      leadingIcon={<Globe className="h-3.5 w-3.5" />}
      align="right"
      menuMinWidth={155}
      showFullLabelOnTrigger={!compact}
    />
  )
}
