import { readFileSync } from 'node:fs'
import * as vue from 'vue'
import { parse, compileScript } from '@vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import * as deploy from '../src/shared/deploy'
import * as rows from '../src/shared/deployOverviewRows'
import { emptyDeploymentFeed } from '../src/shared/deploymentFeed'
import * as feed from '../src/shared/deploymentFeed'
import type { DeploymentRecord } from '../src/shared/deployments'
import * as i18n from '../src/renderer/src/i18n'

const source = readFileSync(new URL('../src/renderer/src/components/DeployOverviewPanel.vue', import.meta.url), 'utf8')
const script = compileScript(parse(source).descriptor, { id: 'shared-deploy-panel', inlineTemplate: true })
const compiled = ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText

async function panel(live: boolean) {
  const now = Date.now()
  const record: DeploymentRecord = {
    id: 'remote', sourceId: 'source', revision: 1, workspaceId: 'workspace', project: 'Projeto remoto',
    machine: 'PC do responsável', publisherId: 'user', publisherName: 'Pessoa responsável', kind: 'script', active: true,
    observedAt: new Date(now).toISOString(), receivedAt: new Date(now).toISOString(),
    steps: [{ id: 'build', title: 'Build', phases: ['build'] }],
    release: { tag: 'v1', status: 'running', phases: { build: { status: 'running', started_at: new Date(now - 5000).toISOString() } } }
  }
  const state = vue.reactive({ settings: null, deployOverview: [], deployOverviewAt: now,
    deployOverviewError: null, deployShared: { ...emptyDeploymentFeed(), configured: true, live, records: [record], serverTime: new Date(now).toISOString(), fetchedAt: now } })
  const module = { exports: {} as { default?: vue.Component } }
  const imports = (name: string) => {
    if (name === 'vue') return vue
    if (name === '@shared/deploy') return deploy
    if (name === '@shared/deployOverviewRows') return rows
    if (name === '@shared/deploymentFeed') return feed
    if (name === '../store') return { state, api: {}, loadProject: () => {}, refreshAllDeploys: () => {}, setShowDeploys: () => {} }
    if (name === '../i18n') return i18n
    if (name === './Icon.vue') return { __esModule: true, default: { render: () => null } }
    throw new Error(`Import inesperado: ${name}`)
  }
  new Function('require', 'module', 'exports', compiled)(imports, module, module.exports)
  const app = vue.createSSRApp(module.exports.default!)
  await i18n.setupInterfaceLanguage(app)
  return renderToString(app)
}

describe('painel real com deploy recebido de outro computador', () => {
  it('renderiza responsável, computador e etapas sem exigir projeto local nem oferecer ações locais', async () => {
    const html = await panel(true)
    expect(html).toContain('Pessoa responsável')
    expect(html).toContain('PC do responsável')
    expect(html).toContain('Projeto remoto')
    expect(html).toContain('1 em execução')
    expect(html).toContain('Em tempo real')
    expect(html).not.toContain('Abrir projeto para ações')
  })
  it('mostra a perda de confirmação e não mantém o contador de ativos ao desconectar', async () => {
    const html = await panel(false)
    expect(html).toContain('Sem confirmação recente')
    expect(html).toContain('desconectado')
    expect(html).not.toContain('1 em execução')
    expect(html).toContain('resultado do deploy ainda não foi confirmado')
  })
})
