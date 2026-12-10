import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'

import de from './locales/de.json'
import en from './locales/en.json'
import es from './locales/es.json'
import fr from './locales/fr.json'
import ja from './locales/ja.json'
import pl from './locales/pl.json'
import pt from './locales/pt.json'

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English', shortLabel: 'EN' },
  { code: 'pl', label: 'Polski', shortLabel: 'PL' },
  { code: 'es', label: 'Español', shortLabel: 'ES' },
  { code: 'pt', label: 'Português', shortLabel: 'PT' },
  { code: 'de', label: 'Deutsch', shortLabel: 'DE' },
  { code: 'fr', label: 'Français', shortLabel: 'FR' },
  { code: 'ja', label: '日本語', shortLabel: 'JA' },
] as const

export type SupportedLanguageCode = (typeof SUPPORTED_LANGUAGES)[number]['code']

const SUPPORTED_SET = new Set<string>(SUPPORTED_LANGUAGES.map((l) => l.code))

export function normalizeLanguageCode(
  raw?: string | null,
): SupportedLanguageCode {
  if (!raw) {
    return 'en'
  }
  const primary = raw.trim().toLowerCase().split(/[-_]/)[0]
  return SUPPORTED_SET.has(primary) ? (primary as SupportedLanguageCode) : 'en'
}

export function getCurrentLanguage(): SupportedLanguageCode {
  return normalizeLanguageCode(i18n.resolvedLanguage || i18n.language)
}

const isBrowser = typeof window !== 'undefined'

if (!i18n.isInitialized) {
  if (isBrowser) {
    i18n.use(LanguageDetector)
  }
  void i18n.use(initReactI18next).init({
    resources: {
      en: { translation: en },
      pl: { translation: pl },
      es: { translation: es },
      pt: { translation: pt },
      de: { translation: de },
      fr: { translation: fr },
      ja: { translation: ja },
    },
    fallbackLng: 'en',
    supportedLngs: SUPPORTED_LANGUAGES.map((l) => l.code),
    nonExplicitSupportedLngs: true,
    load: 'languageOnly',
    interpolation: { escapeValue: false },
    detection: {
      order: ['localStorage', 'navigator'],
      caches: ['localStorage'],
      lookupLocalStorage: 'i18nextLng',
    },
  })
}

if (typeof document !== 'undefined') {
  const syncHtmlLang = (lng?: string) => {
    document.documentElement.lang = normalizeLanguageCode(lng)
  }
  syncHtmlLang(i18n.resolvedLanguage || i18n.language)
  i18n.on('languageChanged', syncHtmlLang)
}

export default i18n
