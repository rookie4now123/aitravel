import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'

import en from './locales/en.json'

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

const localeLoaders: Record<
  Exclude<SupportedLanguageCode, 'en'>,
  () => Promise<{ default: Record<string, unknown> }>
> = {
  de: () => import('./locales/de.json'),
  es: () => import('./locales/es.json'),
  fr: () => import('./locales/fr.json'),
  ja: () => import('./locales/ja.json'),
  pl: () => import('./locales/pl.json'),
  pt: () => import('./locales/pt.json'),
}

export function normalizeLanguageCode(
  raw?: string | null,
): SupportedLanguageCode {
  if (!raw) {
    return 'en'
  }
  const primary = raw.trim().toLowerCase().split(/[-_]/)[0]
  return SUPPORTED_SET.has(primary) ? (primary as SupportedLanguageCode) : 'en'
}

export async function loadLocale(
  lang: string,
): Promise<Record<string, unknown>> {
  const code = normalizeLanguageCode(lang)
  if (code === 'en') {
    return en
  }
  const mod = await localeLoaders[code]()
  return mod.default
}

export function getCurrentLanguage(): SupportedLanguageCode {
  return normalizeLanguageCode(i18n.resolvedLanguage || i18n.language)
}

const lazyLocaleBackend = {
  type: 'backend' as const,
  init: () => {},
  read(
    language: string,
    _namespace: string,
    callback: (
      error: Error | null,
      data: Record<string, unknown> | null,
    ) => void,
  ) {
    const code = normalizeLanguageCode(language)
    if (code === 'en') {
      callback(null, en)
      return
    }
    loadLocale(code)
      .then((data) => callback(null, data))
      .catch((err) =>
        callback(err instanceof Error ? err : new Error(String(err)), null),
      )
  },
}

const isBrowser = typeof window !== 'undefined'

if (!i18n.isInitialized) {
  if (isBrowser) {
    i18n.use(LanguageDetector)
  }
  void i18n
    .use(lazyLocaleBackend)
    .use(initReactI18next)
    .init({
      resources: {
        en: { translation: en },
      },
      partialBundledLanguages: true,
      lng: isBrowser ? undefined : 'en',
      fallbackLng: 'en',
      supportedLngs: SUPPORTED_LANGUAGES.map((l) => l.code),
      nonExplicitSupportedLngs: true,
      load: 'languageOnly',
      interpolation: { escapeValue: false },
      react: { useSuspense: false },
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
