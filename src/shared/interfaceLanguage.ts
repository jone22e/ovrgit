export const INTERFACE_LANGUAGES = {
  pt: { name: 'Português', locale: 'pt-BR' },
  en: { name: 'English', locale: 'en-US' },
  es: { name: 'Español', locale: 'es-419' },
  zh: { name: '简体中文', locale: 'zh-Hans' }
} as const

export type InterfaceLanguage = keyof typeof INTERFACE_LANGUAGES
export type InterfaceLanguagePreference = InterfaceLanguage | 'system'

export function isInterfaceLanguage(value: unknown): value is InterfaceLanguage {
  return typeof value === 'string' && Object.hasOwn(INTERFACE_LANGUAGES, value)
}

export function systemInterfaceLanguage(preferred: readonly string[]): InterfaceLanguage {
  for (const locale of preferred) {
    const language = locale.toLowerCase().split(/[-_]/)[0]
    if (isInterfaceLanguage(language)) return language
  }
  return 'pt'
}

export function resolveInterfaceLanguage(preference: unknown, system: InterfaceLanguage): InterfaceLanguage {
  return isInterfaceLanguage(preference) ? preference : system
}
