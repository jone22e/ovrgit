import { readFileSync } from 'node:fs'
import * as vue from 'vue'
import { parse, compileScript } from '@vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import * as i18n from '../src/renderer/src/i18n'
import * as ago from '../src/renderer/src/ago'
import * as models from '../src/shared/models'
import * as repoGroups from '../src/shared/repoGroups'
import type { AgentSnapshot } from '../src/shared/types'
import type { AgentMissionProgress } from '../src/shared/agentMissionProgress'

function component(file: string, dependencies: Record<string, unknown>): vue.Component {
  const source = readFileSync(new URL(`../src/renderer/src/components/${file}.vue`, import.meta.url), 'utf8')
  const script = compileScript(parse(source).descriptor, { id: file, inlineTemplate: true })
  const compiled = ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  const module = { exports: {} as { default: vue.Component } }
  new Function('require', 'module', 'exports', compiled)((name: string) => {
    if (name === 'vue') return vue
    if (name === '../i18n') return i18n
    if (name in dependencies) return dependencies[name]
    if (name.endsWith('.vue')) return { __esModule: true, default: { render: () => null } }
    throw new Error(`Import inesperado: ${name}`)
  }, module, module.exports)
  return module.exports.default
}

const MissionProgress = component('AgentMissionProgress', {})
const Card = component('AgentCard', {
  './AgentMissionProgress.vue': { __esModule: true, default: MissionProgress },
  '../ago': ago, '@shared/models': models, '@shared/repoGroups': repoGroups,
  '../store': {
    api: {}, ask: async () => false, loadProjectIcon: () => {}, projectIcons: new Map(), saveSettings: async () => {},
    state: vue.reactive({ settings: { repoGroups: [], repoIcons: {} } })
  }
})
const progress: AgentMissionProgress = { label: 'Estornos Taise', completed: 45, total: 100, unit: 'pedidos', status: 'active', updatedAt: Date.now() }
async function card(mission: AgentMissionProgress | null = progress, compact = true) {
  const a: AgentSnapshot = {
    uid: 'agente', title: 'Estornos Taise', project: 'flexi2', provider: 'codex', model: 'GPT', modelId: 'gpt',
    effort: 'high', mode: 'full', status: 'done', since: Date.now(), lastUser: '', cwd: '/projeto',
    schedule: { sessionId: 'sessao', count: 1, nextRunAt: null }, missionProgress: mission ?? undefined
  }
  const app = vue.createSSRApp(Card, { a, compact, n: null, now: Date.now(), selected: false })
  await i18n.setupInterfaceLanguage(app)
  return renderToString(app)
}

describe('progresso no cartão real do agente', () => {
  it('mostra o progresso parcial antes dos sinais vitais mesmo após a resposta terminar', async () => {
    const html = await card()
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-valuenow="45"')
    expect(html).toContain('aria-valuemax="100"')
    expect(html).toContain('width:45%')
    expect(html).toContain('Missão em andamento')
    expect(html).toContain('45/100 pedidos')
    expect(html.indexOf('role="progressbar"')).toBeLessThan(html.indexOf('class="list-vitals"'))
    expect(html).not.toContain('Missão concluída')
  })
  it('só mostra conclusão explícita; pausa e ausência de missão preservam seus estados', async () => {
    expect(await card({ ...progress, completed: 100 })).toContain('Missão em andamento')
    expect(await card({ ...progress, completed: 100, status: 'completed' })).toContain('Missão concluída')
    expect(await card({ ...progress, status: 'paused' })).toContain('Missão pausada')
    expect(await card(null)).not.toContain('role="progressbar"')
  })
  it('também apresenta a contagem no cartão expandido', async () => {
    const html = await card(progress, false)
    expect(html).toContain('aria-valuenow="45"')
    expect(html).toContain('width:45%')
  })
  it.each([true, false])('só exibe a barra a partir de três itens (compacto: %s)', async (compact) => {
    expect(await card({ ...progress, completed: 1, total: 1, status: 'completed' }, compact)).not.toContain('role="progressbar"')
    expect(await card({ ...progress, completed: 2, total: 2, status: 'completed' }, compact)).not.toContain('role="progressbar"')
    expect(await card({ ...progress, completed: 1, total: 2 }, compact)).not.toContain('role="progressbar"')
    expect(await card({ ...progress, completed: 1, total: 3 }, compact)).toContain('role="progressbar"')
  })
})
