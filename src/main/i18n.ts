import { app } from 'electron'
import { isInterfaceLanguage, systemInterfaceLanguage } from '../shared/interfaceLanguage'
import { interfaceText, type InterfaceValues } from '../shared/interfaceText'
import { getSettings } from './settings'

export function getSystemInterfaceLanguage() {
  return systemInterfaceLanguage(app.getPreferredSystemLanguages())
}

export function nativeText(source: string, values?: InterfaceValues): string {
  const preference = getSettings().interfaceLanguage
  const language = isInterfaceLanguage(preference) ? preference : getSystemInterfaceLanguage()
  return interfaceText(language, source, values)
}
