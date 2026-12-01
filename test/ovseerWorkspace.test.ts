import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  settings: { ovseerUrl: 'https://ovseer.example', ovseerWorkspaceId: null as string | null },
  save: vi.fn(), changed: vi.fn(), browser: vi.fn()
}))
const userData = mkdtempSync(path.join(tmpdir(), 'ovseer-workspace-'))
const tokenFile = path.join(userData, 'ovseer-token.bin')
const token = 'ovg_test_token_for_workspace'
vi.mock('electron', () => ({
  app: { getPath: () => userData }, safeStorage: { isEncryptionAvailable: () => false }, shell: { openExternal: state.browser },
  webContents: { getAllWebContents: () => [{ isDestroyed: () => false, send: state.changed }] }
}))
vi.mock('../src/main/settings', () => ({ getSettings: () => state.settings, saveSettings: (patch: object) => {
  state.save(patch); state.settings = { ...state.settings, ...patch }; return state.settings
} }))
const ovseer = await import('../src/main/ovseer')
const workspaces = [{ id: 'first', name: 'C2S Business' }, { id: 'chosen', name: 'Outro workspace' }]
const response = (list = workspaces) => ({ ok: true, status: 200, text: async () => JSON.stringify({ user: { id: 'user', name: 'Pessoa' }, workspaces: list }) })
beforeEach(() => {
  state.settings = { ovseerUrl: 'https://ovseer.example', ovseerWorkspaceId: null }
  state.save.mockClear(); state.changed.mockClear(); state.browser.mockClear()
  writeFileSync(tokenFile, token, { mode: 0o600 })
  vi.stubGlobal('fetch', vi.fn(async () => response()))
})
afterEach(() => vi.unstubAllGlobals())
afterAll(() => rmSync(userData, { recursive: true, force: true }))

describe('workspace exibido e conexão de deploy usam a mesma seleção', () => {
  it('persiste o primeiro workspace exibido quando o ID salvo está nulo e habilita a conexão de deploy', async () => {
    expect(ovseer.deploymentConnection()).toBeNull()
    expect((await ovseer.status()).connected).toBe(true)
    expect(state.settings.ovseerWorkspaceId).toBe('first')
    expect(ovseer.deploymentConnection()?.workspaceId).toBe('first')
    expect(state.changed).toHaveBeenCalledWith('settings:changed', state.settings)
    expect(state.browser).not.toHaveBeenCalled()
  })
  it('preserva uma escolha válida e não regrava a configuração em consultas seguintes', async () => {
    state.settings.ovseerWorkspaceId = 'chosen'
    await ovseer.status()
    expect(ovseer.deploymentConnection()?.workspaceId).toBe('chosen')
    expect(state.save).not.toHaveBeenCalled()
    expect(state.changed).not.toHaveBeenCalled()
  })
  it('substitui uma seleção indisponível pelo mesmo primeiro workspace usado pela interface', async () => {
    state.settings.ovseerWorkspaceId = 'removed'
    await ovseer.status()
    expect(state.settings.ovseerWorkspaceId).toBe('first')
  })
  it('remove a seleção se a resposta autenticada não contém mais nenhum workspace', async () => {
    state.settings.ovseerWorkspaceId = 'chosen'
    vi.stubGlobal('fetch', vi.fn(async () => response([])))
    await ovseer.status()
    expect(state.settings.ovseerWorkspaceId).toBeNull()
    expect(ovseer.deploymentConnection()).toBeNull()
  })
  it('não escolhe workspace a partir de falha de rede ou de uma sessão desconectada', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    await ovseer.status()
    expect(state.save).not.toHaveBeenCalled()
    rmSync(tokenFile)
    expect((await ovseer.status()).connected).toBe(false)
    expect(state.save).not.toHaveBeenCalled()
  })
  it('uma resposta atrasada não sobrescreve uma escolha explícita feita durante a consulta', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { state.settings.ovseerWorkspaceId = 'chosen'; return response() }))
    await ovseer.status()
    expect(state.settings.ovseerWorkspaceId).toBe('chosen')
    expect(state.save).not.toHaveBeenCalled()
  })
  it('uma resposta da credencial anterior não persiste a seleção na conta nova', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { writeFileSync(tokenFile, 'ovg_another_test_token'); return response() }))
    await ovseer.status()
    expect(state.save).not.toHaveBeenCalled()
    expect(ovseer.deploymentConnection()).toBeNull()
  })
})

describe('token de voz liberado pelo servidor', () => {
  const answer = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: status < 400, status, text: async () => JSON.stringify(body) })))

  it('pede o token com a conta conectada e o devolve só quando o servidor o entrega', async () => {
    answer(200, { token: ' hf_do_servidor ' })
    expect(await ovseer.voiceDownloadToken()).toBe('hf_do_servidor')
    expect(vi.mocked(fetch)).toHaveBeenCalledWith('https://ovseer.example/api/ovrgit/voice/token', expect.objectContaining({ method: 'GET', headers: expect.objectContaining({ Authorization: `Bearer ${token}` }) }))
    answer(200, {})
    expect(await ovseer.voiceDownloadToken()).toBeNull()
  })

  it('sem token no servidor, conta não liberada ou servidor antigo: segue sem ele, sem erro', async () => {
    for (const status of [403, 404, 500]) {
      answer(status, { error: 'indisponível' })
      expect(await ovseer.voiceDownloadToken()).toBeNull()
    }
  })

  it('sem conta conectada não chama o servidor', async () => {
    rmSync(tokenFile, { force: true })
    answer(200, { token: 'hf_do_servidor' })
    expect(await ovseer.voiceDownloadToken()).toBeNull()
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
  })
})
