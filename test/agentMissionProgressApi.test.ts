import { afterAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startAgentApi, stopAgentApi } from '../src/main/agentApi'
import { AgentMissionProgressStore } from '../src/main/agentMissionProgress'

const dir = mkdtempSync(path.join(os.tmpdir(), 'ovseer-mission-api-'))
const store = new AgentMissionProgressStore(path.join(dir, 'missions.json'))
let sessionId: string | null = 'sessao'
const api = await startAgentApi({
  missionProgress: {
    agent: (uid) => ['agente', 'reaberto'].includes(uid) ? { provider: 'codex', sessionId } : null,
    get: (...args) => store.get(...args), set: (...args) => store.set(...args), remove: (...args) => store.remove(...args)
  },
  services: () => [], states: () => [], start: async () => {}, stop: () => {}, output: () => [],
  create: () => { throw new Error('fora do escopo') }
})
const call = (method = 'GET', body?: unknown, uid = 'agente', token = api.token) => fetch(`http://127.0.0.1:${api.port}/agents/${uid}/progress`, {
  method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  ...(body !== undefined ? { body: JSON.stringify(body) } : {})
})
afterAll(() => { stopAgentApi(); rmSync(dir, { recursive: true, force: true }) })

describe('API do progresso da missão', () => {
  it('autentica e exige a sessão atual antes de criar, atualizar ou remover', async () => {
    expect((await call('GET', undefined, 'agente', 'errado')).status).toBe(401)
    expect((await call('GET', undefined, 'ausente')).status).toBe(404)
    expect((await (await call()).json())).toEqual({ sessionId: 'sessao', progress: null })
    expect((await call('POST')).status).toBe(405)
    sessionId = null
    expect((await call()).status).toBe(409)
    sessionId = 'sessao'
    expect((await call('PUT', {})).status).toBe(409)
    expect((await call('PUT', [])).status).toBe(400)
    expect((await call('PATCH', { sessionId, completed: 1 })).status).toBe(400)
    expect((await call('PUT', { sessionId, label: 'Estornos', completed: 12, total: 100 })).status).toBe(201)
    expect((await call('PATCH', { sessionId: 'antiga', completed: 99 })).status).toBe(409)
    expect((await call('DELETE', { sessionId: 'antiga' })).status).toBe(409)
    expect((await call('PATCH', { sessionId, updatedAt: 0 })).status).toBe(400)
    expect((await call('PATCH', { sessionId, completed: 101 })).status).toBe(400)
    const updated = await call('PATCH', { sessionId, completed: 45 })
    expect(updated.status).toBe(200)
    expect((await updated.json()).progress).toMatchObject({ label: 'Estornos', completed: 45, total: 100, status: 'active' })
    // Reabrir a janela muda uid, mas mantém o acompanhamento da mesma sessão.
    expect((await (await call('GET', undefined, 'reaberto')).json()).progress.completed).toBe(45)
    sessionId = 'nova-conversa'
    expect((await (await call()).json()).progress).toBeNull()
    expect((await call('PATCH', { sessionId: 'sessao', completed: 46 })).status).toBe(409)
    sessionId = 'sessao'
    expect((await (await call()).json()).progress.completed).toBe(45)
    expect((await call('PATCH', { sessionId, status: 'completed' })).status).toBe(400)
    expect((await call('PATCH', { sessionId, completed: 100 })).status).toBe(200)
    expect((await (await call()).json()).progress.status).toBe('active')
    expect((await call('PATCH', { sessionId, status: 'completed' })).status).toBe(200)
    expect((await call('DELETE', { sessionId, completed: 0 })).status).toBe(400)
    expect((await call('DELETE', { sessionId })).status).toBe(200)
    expect((await (await call()).json()).progress).toBeNull()
  })
})
