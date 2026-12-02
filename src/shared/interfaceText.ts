import { createInstance } from 'i18next'
import type { InterfaceLanguage } from './interfaceLanguage'
import en from './locales/en.json'
import es from './locales/es.json'
import zh from './locales/zh.json'

const i18n = createInstance()
void i18n.init({
  lng: 'pt',
  fallbackLng: 'pt',
  supportedLngs: ['pt', 'en', 'es', 'zh'],
  resources: {
    pt: { translation: {} },
    en: { translation: en },
    es: { translation: es },
    zh: { translation: zh }
  },
  initAsync: false,
  keySeparator: false,
  nsSeparator: false,
  interpolation: { prefix: '{', suffix: '}', escapeValue: false }
})

export type InterfaceValues = Record<string, unknown>

export function interfaceText(language: InterfaceLanguage, source: string, values?: InterfaceValues): string {
  return i18n.t(source, { lng: language, defaultValue: source, replace: values, skipInterpolation: !values })
}
