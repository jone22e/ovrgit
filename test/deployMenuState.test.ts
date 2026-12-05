import { readFileSync } from 'node:fs'
import * as vue from 'vue'
import { parse, compileScript } from '@vue/compiler-sfc'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as deploy from '../src/shared/deploy'
import * as i18n from '../src/renderer/src/i18n'

// Executa os handlers reais do menu, com IPC controlado e sem abrir navegador.
const source = readFileSync(new URL('../src/renderer/src/components/DeployMenu.vue', import.meta.url), 'utf8')
const script = compileScript(parse(source).descriptor, { id: 'deploy-menu-state' })
const compiled = ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
const operation: deploy.DeployOperation = { operation_id: 'op-new', release_tag: 'v2', name: 'deploy', started_at: '', cancellable: true }
const snapshot = (active = false): deploy.DeploySnapshot => ({ console: 'ready', origin: '', operation: active ? operation : null, releases: [], current: null, expectedTests: 0, lockSupported: true })
const scopes: vue.EffectScope[] = []
beforeEach(() => {
  const stored = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: vi.fn((key: string) => stored.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => stored.set(key, value))
  })
})
afterEach(() => {
  scopes.splice(0).forEach((scope) => scope.stop())
  vi.unstubAllGlobals()
})

function pending<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
interface Bindings {
  manifest: vue.Ref<deploy.DeployManifest | null>
  snap: vue.Ref<deploy.DeploySnapshot | null>
  plan: vue.Ref<deploy.DeployPlanResult | null>
  planning: vue.Ref<boolean>
  authenticated: vue.Ref<boolean>
  totp: vue.Ref<boolean | null>
  lockError: vue.Ref<string>
  operation: vue.ComputedRef<deploy.DeployOperation | null>
  busy: vue.Ref<string>
  lock: vue.Ref<deploy.DeployLock | null>
  failed: vue.ComputedRef<boolean>
  failureDismissed: vue.ComputedRef<boolean>
  triggerState: vue.ComputedRef<{ label: string; tone: string }>
  clearError(): void
  runDeploy(): Promise<void>
  refresh(): Promise<void>
  refreshLock(): Promise<void>
  acceptTestProgress(progress: deploy.DeployTestProgress): void
}
function menu(root = '/project') {
  const api = {
    deployRun: vi.fn(async () => operation),
    deploySnapshot: vi.fn(async () => snapshot(true)),
    deployLock: vi.fn(async (): Promise<deploy.DeployLock> => ({ status: 'free', stale: false, location: '', lock: null, checked_at: '' })),
    deployAuthStatus: vi.fn(async () => ({ enabled: true, authenticated: true }))
  }
  const toast = vi.fn()
  const state = vue.reactive({ repo: { root }, deployOverview: [], showSettings: false })
  const module = { exports: {} as { default: { setup(props: object, context: object): Bindings } } }
  const imports = (name: string) => {
    if (name === 'vue') return { ...vue, onMounted: () => {}, onUnmounted: () => {} }
    if (name === '@shared/deploy') return deploy
    if (name === '../store') return { api, state, toast }
    if (name === '../i18n') return i18n
    if (name.endsWith('.vue')) return { __esModule: true, default: {} }
    throw new Error(`Import inesperado: ${name}`)
  }
  new Function('require', 'module', 'exports', compiled)(imports, module, module.exports)
  const scope = vue.effectScope(); scopes.push(scope)
  const bindings = scope.run(() => module.exports.default.setup({}, { expose: () => {} }))!
  bindings.manifest.value = deploy.parseDeployManifest(JSON.stringify({ ovseer: 'deploy', version: 1, kind: 'console', start: 'make deploy-console', port: 3098 }))
  bindings.snap.value = snapshot()
  bindings.plan.value = { plan_id: 'plan-new', plan: { tag: 'v2', commit: '', previous_tag: 'v1', order: '' } }
  bindings.planning.value = true
  bindings.authenticated.value = true
  bindings.totp.value = true
  return { bindings, api, toast }
}

describe('confirmação de início no menu de deploy', () => {
  it('dispensa o erro sem alterar a release ou a trava e mantém a limpeza após atualizar e reabrir', async () => {
    const { bindings, api } = menu()
    const failed: deploy.DeploySnapshot = { ...snapshot(), current: {
      tag: 'v1', status: 'failed', updated_at: '2026-12-05T12:00:00Z', phases: {
        publish_release_tag: { status: 'failed', error: 'main local diverge de origin/main' }
      }
    } }
    bindings.planning.value = false
    bindings.snap.value = structuredClone(failed)
    const before = JSON.stringify(bindings.snap.value)
    expect(bindings.triggerState.value.tone).toBe('failed')
    bindings.clearError()
    expect(bindings.failureDismissed.value).toBe(true)
    expect(bindings.triggerState.value.tone).toBe('neutral')
    expect(JSON.stringify(bindings.snap.value)).toBe(before)
    expect(api.deployRun).not.toHaveBeenCalled()
    expect(api.deployLock).not.toHaveBeenCalled()
    api.deploySnapshot.mockResolvedValueOnce(structuredClone(failed))
    await bindings.refresh()
    expect(bindings.failureDismissed.value).toBe(true)
    const reopened = menu().bindings
    reopened.snap.value = structuredClone(failed)
    expect(reopened.failureDismissed.value).toBe(true)
    const other = menu('/other').bindings
    other.snap.value = structuredClone(failed)
    expect(other.failureDismissed.value).toBe(false)
    bindings.lock.value = { status: 'active', stale: false, location: '', lock: null, checked_at: '' }
    bindings.clearError()
    expect(bindings.lock.value.status).toBe('active')
    expect(bindings.triggerState.value.label).toBe('Trava ativa')
  })

  it('volta a avisar se outra tentativa falha com a mesma mensagem na mesma release', () => {
    const { bindings } = menu()
    bindings.planning.value = false
    bindings.snap.value = { ...snapshot(), current: {
      tag: 'v1', status: 'failed', phases: {}, last_attempt: {
        operation: 'resume', status: 'failed', phase: 'orquestracao_local', host: 'Mac', user: 'operador',
        started_at: '2026-12-05T12:00:00Z', finished_at: '2026-12-05T12:01:00Z', error: 'main local diverge de origin/main'
      }
    } }
    bindings.clearError()
    expect(bindings.failureDismissed.value).toBe(true)
    bindings.snap.value.current!.last_attempt!.finished_at = '2026-12-05T12:02:00Z'
    expect(bindings.failureDismissed.value).toBe(false)
    expect(bindings.triggerState.value.tone).toBe('failed')
  })

  it('não dispensa erro durante uma operação nem enquanto há uma ação pendente', () => {
    const { bindings } = menu()
    bindings.snap.value = { ...snapshot(), current: { tag: 'v2', status: 'failed', phases: {} } }
    bindings.busy.value = 'resume'
    bindings.clearError()
    expect(bindings.failureDismissed.value).toBe(false)
    bindings.busy.value = ''
    bindings.snap.value.operation = operation
    bindings.clearError()
    expect(bindings.failureDismissed.value).toBe(false)
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })

  it('atualiza a quantidade a cada resultado e mantém o avanço quando chega uma consulta mais antiga', async () => {
    const { bindings, api } = menu()
    const active = snapshot(true)
    active.current = { tag: 'v2', status: 'validating', phases: { tests: { status: 'running', result: { total: 10, passed: 0, failed: 0 } } } }
    bindings.snap.value = structuredClone(active)
    for (const passed of [1, 2, 3]) {
      bindings.acceptTestProgress({ root: '/project', tag: 'v2', operationId: operation.operation_id, total: 10, passed, failed: 0 })
      expect(bindings.snap.value.current?.phases.tests.result?.passed).toBe(passed)
    }
    bindings.acceptTestProgress({ root: '/other', tag: 'v2', operationId: operation.operation_id, total: 10, passed: 9, failed: 0 })
    api.deploySnapshot.mockResolvedValueOnce(active)
    await bindings.refresh()
    expect(bindings.snap.value.current?.phases.tests.result?.passed).toBe(3)
  })
  it('mostra a operação confirmada sem esperar a próxima consulta e remove o erro anterior da trava', async () => {
    const { bindings, api } = menu()
    const next = pending<deploy.DeploySnapshot>()
    api.deploySnapshot.mockReturnValueOnce(next.promise)
    bindings.lockError.value = 'TypeError: fetch failed'
    const starting = bindings.runDeploy()
    await vi.waitFor(() => expect(bindings.operation.value?.operation_id).toBe(operation.operation_id))
    expect(bindings.planning.value).toBe(false)
    expect(bindings.lockError.value).toBe('')
    expect(api.deployLock).toHaveBeenCalledTimes(1)
    next.resolve(snapshot(true))
    await starting
    expect(bindings.busy.value).toBe('')
    expect(api.deployRun).toHaveBeenCalledTimes(1)
  })
  it('descarta consultas anteriores ao início que chegam depois da confirmação', async () => {
    const { bindings, api } = menu()
    const oldSnapshot = pending<deploy.DeploySnapshot>(), oldLock = pending<deploy.DeployLock>()
    api.deploySnapshot.mockReturnValueOnce(oldSnapshot.promise)
    api.deployLock.mockReturnValueOnce(oldLock.promise)
    const reading = bindings.refresh(), locking = bindings.refreshLock()
    await bindings.runDeploy()
    oldSnapshot.resolve(snapshot())
    oldLock.reject(new TypeError('fetch failed'))
    await Promise.all([reading, locking])
    expect(bindings.operation.value?.operation_id).toBe(operation.operation_id)
    expect(bindings.lockError.value).toBe('')
  })
  it('continua mostrando falhas novas da trava após a confirmação do início', async () => {
    const { bindings, api } = menu()
    api.deployLock.mockRejectedValue(new Error('Consulta atual indisponível'))
    await bindings.runDeploy()
    expect(bindings.operation.value?.operation_id).toBe(operation.operation_id)
    expect(bindings.lockError.value).toBe('Consulta atual indisponível')
  })
  it('mantém a falha e o plano quando não há confirmação de início, sem repetir o comando', async () => {
    const { bindings, api, toast } = menu()
    api.deployRun.mockRejectedValue(new Error('Resposta não confirmada'))
    bindings.lockError.value = 'Consulta indisponível'
    await bindings.runDeploy()
    expect(bindings.operation.value).toBeNull()
    expect(bindings.planning.value).toBe(true)
    expect(bindings.lockError.value).toBe('Consulta indisponível')
    expect(bindings.busy.value).toBe('')
    expect(api.deployRun).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledWith('Resposta não confirmada')
  })
})
