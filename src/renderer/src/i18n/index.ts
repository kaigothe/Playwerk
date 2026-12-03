import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import de from './locales/de.json'
import en from './locales/en.json'

export const defaultNS = 'common'
export const supportedLanguages = ['de', 'en'] as const
export type Language = (typeof supportedLanguages)[number]

export const resources = {
  de: { common: de },
  en: { common: en },
} as const

/** German is the default and fallback language (docs/DECISIONS.md). */
void i18n.use(initReactI18next).init({
  resources,
  lng: 'de',
  fallbackLng: 'de',
  supportedLngs: supportedLanguages,
  defaultNS,
  ns: [defaultNS],
  interpolation: {
    // React already escapes rendered strings.
    escapeValue: false,
  },
  returnNull: false,
})

i18n.on('languageChanged', (lng) => {
  document.documentElement.lang = lng
})

export default i18n
