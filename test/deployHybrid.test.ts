import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ engineBusy: false, sharedBusy: false, offline: false, reserveMakesEngineBusy: false,
  acquire: vi.fn(), renew: vi.fn(), release: vi.fn(), force: vi.fn(), auth: vi.fn(), twoFactor: vi.fn(), dispatches: 0, sequence: 0 }))
const base = mkdtempSync(path.join(tmpdir(), 'deploy-hybrid-'))
vi.mock('electron', () => ({ app: { getPath: () => base }, shell: {}, webContents: { getAllWebContents: () => [] } }))
vi.mock('../src/main/settings', () => ({ getSettings: () => ({ recentProjects: [], services: [] }), saveSettings: vi.fn() }))
vi.mock('../src/main/services', () => ({}))
vi.mock('../src/main/deploymentIdentity', () => ({ deploymentIdentity: async () => ({ projectKey: 'a'.repeat(64), environment: 'default' }) }))
vi.mock('../src/main/deployAuth', () => ({ requireCode: state.auth, requireCodeAlways: state.twoFactor }))
vi.mock('../src/main/deployScript', () => ({}))
vi.mock('../src/main/ovseer', () => ({
  deploymentConnection: () => ({ url: 'https://example.test', workspaceId: 'workspace' }), deploymentDestination: () => 'destination',
  sharedDeployLock: async () => {
    if (state.offline) throw new Error('Ovseer offline')
    return state.sharedBusy ? { id: 'other', publisherName: 'Outra pessoa', machine: 'Outro PC', stale: false } : null
  },
  acquireDeployLock: async (claim: unknown) => {
    state.acquire(claim)
    if (state.offline) throw new Error('Ovseer offline')
    if (state.sharedBusy) throw new Error('Reserva ocupada no Ovseer')
    if (state.reserveMakesEngineBusy) state.engineBusy = true
    return {}
  }, renewDeployLock: state.renew, releaseDeployLock: state.release, forceReleaseDeployLock: state.force,
}))
const deploy = await import('../src/main/deploy')
const root = (name: string) => {
  const folder = path.join(base, name)
  mkdirSync(path.join(folder, '.ovseer'), { recursive: true })
  writeFileSync(path.join(folder, '.ovseer/deploy.json'), JSON.stringify({ ovseer: 'deploy', version: 1, kind: 'console', start: 'make deploy-console', port: 3098 }))
  return folder
}
beforeEach(() => {
  state.engineBusy = state.sharedBusy = state.offline = state.reserveMakesEngineBusy = false
  state.dispatches = 0
  state.acquire.mockClear(); state.renew.mockClear(); state.release.mockClear(); state.force.mockClear()
  state.auth.mockReset(); state.twoFactor.mockReset()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => {
    if (url.endsWith('/api/lock')) return { lock: { status: state.engineBusy ? 'active' : 'free', stale: false, location: 'S3', lock: state.engineBusy ? { user: 'Operador', host: 'PC', tag: 'other' } : null } }
    if (url.endsWith('/api/bootstrap')) return { token: 'test', active_operation: null, releases: [], expected_test_total: 0 }
    if (url.endsWith('/api/plan')) { state.sequence++; return { plan_id: `plan-${state.sequence}`, plan: { tag: `v${state.sequence}` } } }
    if (url.endsWith('/api/deploy') || url.endsWith('/resume')) { state.dispatches++; return { operation: { operation_id: 'op', release_tag: `v${state.sequence}`, name: 'deploy', started_at: '', cancellable: true } } }
    return {}
  } })))
})
afterEach(() => { vi.unstubAllGlobals() })
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('integração das duas travas antes de iniciar ou retomar', () => {
  it('identifica a sessão do console sem expor o token de mutação no snapshot', async () => {
    const folder = root('console-session')
    const first = await deploy.snapshot(folder)
    expect(first.engineSession).toMatch(/^[a-f0-9]{64}$/)
    expect(first.engineSession).not.toBe('test')
    expect((await deploy.snapshot(folder)).engineSession).toBe(first.engineSession)
    expect(JSON.stringify(first)).not.toContain('"token"')
  })
  it('não despacha se outro usuário adquirir a reserva após a geração do plano', async () => {
    const folder = root('remote-busy'), plan = await deploy.plan(folder, false)
    state.sharedBusy = true
    await expect(deploy.run(folder, plan.plan_id)).rejects.toThrow('Reserva ocupada')
    expect(state.dispatches).toBe(0)
  })
  it('não despacha e devolve a reserva se o S3 for ocupado depois da reserva do Ovseer', async () => {
    const folder = root('s3-busy'), plan = await deploy.plan(folder, false)
    state.reserveMakesEngineBusy = true
    await expect(deploy.run(folder, plan.plan_id)).rejects.toThrow('trava do motor')
    expect(state.release).toHaveBeenCalled()
    expect(state.dispatches).toBe(0)
  })
  it('não despacha sem confirmação do Ovseer mesmo com S3 livre', async () => {
    const folder = root('offline'), plan = await deploy.plan(folder, false)
    state.offline = true
    await expect(deploy.run(folder, plan.plan_id)).rejects.toThrow('Ovseer offline')
    expect(state.dispatches).toBe(0)
  })
  it('retomada também exige reserva e mantém o MFA antes das verificações externas', async () => {
    state.sharedBusy = true
    await expect(deploy.resume(root('resume-busy'), 'old-v1')).rejects.toThrow('Reserva ocupada')
    expect(state.auth).toHaveBeenCalled()
    expect(state.dispatches).toBe(0)
    state.twoFactor.mockImplementation(() => { throw new Error('código obrigatório') })
    await expect(deploy.releaseLock(root('unlock'), 'bad')).rejects.toThrow('código obrigatório')
    expect(state.force).not.toHaveBeenCalled()
  })
  it('consulta a combinação e inicia somente com ambas as travas livres', async () => {
    const folder = root('success'), plan = await deploy.plan(folder, false)
    await deploy.run(folder, plan.plan_id)
    expect(state.acquire).toHaveBeenCalledTimes(1)
    expect(state.renew).toHaveBeenCalledTimes(1)
    expect(state.dispatches).toBe(1)
  })
})
