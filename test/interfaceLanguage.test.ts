import { createSSRApp } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { setupInterfaceLanguage } from '../src/renderer/src/i18n'
import type { InterfaceLanguagePreference } from '../src/shared/interfaceLanguage'
import { resolveInterfaceLanguage, systemInterfaceLanguage } from '../src/shared/interfaceLanguage'
import { interfaceText } from '../src/shared/interfaceText'
import en from '../src/shared/locales/en.json'
import es from '../src/shared/locales/es.json'
import zh from '../src/shared/locales/zh.json'

describe('idioma da interface', () => {
  it('usa o primeiro idioma compatível na ordem de preferência do sistema', () => {
    expect(systemInterfaceLanguage(['fr-CA', 'es-MX', 'en-US'])).toBe('es')
    expect(systemInterfaceLanguage(['zh-Hant-TW'])).toBe('zh')
    expect(systemInterfaceLanguage(['en_GB', 'pt-BR'])).toBe('en')
  })

  it('tem português como padrão quando o sistema não oferece um idioma compatível', () => {
    expect(systemInterfaceLanguage(['it-IT'])).toBe('pt')
    expect(systemInterfaceLanguage([])).toBe('pt')
  })

  it('respeita a escolha salva e permite voltar ao idioma do sistema', () => {
    expect(resolveInterfaceLanguage('pt', 'en')).toBe('pt')
    expect(resolveInterfaceLanguage('system', 'en')).toBe('en')
    expect(resolveInterfaceLanguage(undefined, 'zh')).toBe('zh')
    expect(resolveInterfaceLanguage('constructor', 'es')).toBe('es')
  })

  it('traduz controles e preserva os valores inseridos nos textos', () => {
    expect(interfaceText('pt', 'Idioma da interface')).toBe('Idioma da interface')
    expect(interfaceText('en', 'Idioma da interface')).toBe('Interface language')
    expect(interfaceText('es', 'Idioma da interface')).toBe('Idioma de la interfaz')
    expect(interfaceText('zh', 'Idioma da interface')).toBe('界面语言')
    expect(interfaceText('en', 'Idioma do sistema ({value1})', { value1: 'Español' })).toBe('System language (Español)')
    expect(interfaceText('en', 'Texto {value1}', { value1: '<a>& {value2}' })).toBe('Texto <a>& {value2}')
  })

  it('atualiza os textos da janela ao receber uma mudança da preferência', async () => {
    type Preference = { interfaceLanguage: InterfaceLanguagePreference }
    let onSettingsChanged: (settings: Preference) => void = () => undefined
    const documentElement = { lang: '' }
    vi.stubGlobal('window', { ovseer: {
      getSystemInterfaceLanguage: async () => 'es',
      getSettings: async () => ({ interfaceLanguage: 'system' }),
      onSettingsChanged: (callback: typeof onSettingsChanged) => { onSettingsChanged = callback }
    } })
    vi.stubGlobal('document', { documentElement })
    try {
      const app = createSSRApp({})
      await setupInterfaceLanguage(app)
      expect(documentElement.lang).toBe('es-419')
      expect(app.config.globalProperties.$t('Configurações')).toBe('Configuración')
      onSettingsChanged({ interfaceLanguage: 'zh' })
      expect(documentElement.lang).toBe('zh-Hans')
      expect(app.config.globalProperties.$t('Configurações')).toBe('设置')
      onSettingsChanged({ interfaceLanguage: 'system' })
      expect(documentElement.lang).toBe('es-419')
      onSettingsChanged({ interfaceLanguage: 'pt' })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('mantém os mesmos textos e campos de interpolação em todos os catálogos', () => {
    const keys = Object.keys(en).sort()
    const fields = (value: string) => value.match(/\{value\d+\}/g)?.sort() ?? []
    for (const catalog of [en, es, zh]) {
      expect(Object.keys(catalog).sort()).toEqual(keys)
      for (const [source, translated] of Object.entries(catalog)) {
        expect(translated.trim(), source).not.toBe('')
        expect(fields(translated), source).toEqual(fields(source))
      }
    }
  })
})
