import { computed, shallowRef, type App } from 'vue'
import { INTERFACE_LANGUAGES, resolveInterfaceLanguage, type InterfaceLanguage } from '../../shared/interfaceLanguage'
import { interfaceText, type InterfaceValues } from '../../shared/interfaceText'
import { count as countWithLabel } from '../../shared/plural'
import type { Settings } from '../../shared/types'

const language = shallowRef<InterfaceLanguage>('pt')
export const systemLanguage = shallowRef<InterfaceLanguage>('pt')
export const interfaceLocale = computed(() => INTERFACE_LANGUAGES[language.value].locale)

export function t(source: string, values?: InterfaceValues): string {
  return interfaceText(language.value, source, values)
}

export function count(number: number, singular: string, plural: string): string {
  return countWithLabel(number, t(singular), t(plural))
}

declare module 'vue' {
  interface ComponentCustomProperties {
    $t: typeof t
  }
}

export async function setupInterfaceLanguage(app?: App) {
  if (app) app.config.globalProperties.$t = t
  const api = globalThis.window?.ovseer
  if (!api) return

  let changedSettings: Settings | undefined
  const apply = (settings: Settings | undefined) => {
    language.value = resolveInterfaceLanguage(settings?.interfaceLanguage, systemLanguage.value)
    document.documentElement.lang = interfaceLocale.value
  }
  api.onSettingsChanged((settings) => {
    changedSettings = settings
    apply(settings)
  })
  const [system, settings] = await Promise.all([
    api.getSystemInterfaceLanguage().catch(() => undefined),
    api.getSettings().catch(() => undefined)
  ])
  systemLanguage.value = system ?? 'pt'
  apply(changedSettings ?? settings)
}
