import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { AgentMissionProgressStore } from '../src/main/agentMissionProgress'
import { missionProgress } from '../src/shared/agentMissionProgress'
import { agentMissionProgressNote } from '../src/shared/agentMissionProgressNote'

const dirs: string[] = []
function setup() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ovseer-mission-'))
  dirs.push(dir)
  const file = path.join(dir, 'progress.json')
  return { file, store: new AgentMissionProgressStore(file) }
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })
const input = { label: 'Estornos', completed: 12, total: 80, unit: 'pedidos' }

describe('progresso persistente da missão', () => {
  it('mantém a contagem entre rodadas e reinícios, isolada por sessão e provedor', () => {
    const { file, store } = setup()
    expect(store.get('codex', 'sessao')).toBeNull()
    store.set('codex', 'sessao', input, true)
    const result = store.set('codex', 'sessao', { completed: 25 }, false)
    expect(result).toMatchObject({ ...input, completed: 25, status: 'active' })
    result.completed = 99
    const reopened = new AgentMissionProgressStore(file)
    expect(reopened.get('codex', 'sessao')).toMatchObject({ completed: 25, total: 80, status: 'active' })
    expect(reopened.get('claude', 'sessao')).toBeNull()
    expect(reopened.get('codex', 'outra')).toBeNull()
    expect(reopened.set('codex', 'sessao', { completed: 25 }, false).completed).toBe(25)
    reopened.remove('codex', 'sessao')
    expect(new AgentMissionProgressStore(file).get('codex', 'sessao')).toBeNull()
  })
  it('exige conclusão explícita e não troca a missão ao atualizar a contagem', () => {
    const { store } = setup()
    store.set('codex', 'sessao', input, true)
    expect(store.set('codex', 'sessao', { completed: 80 }, false).status).toBe('active')
    expect(store.set('codex', 'sessao', { status: 'completed' }, false).status).toBe('completed')
    expect(() => store.set('codex', 'sessao', { completed: 79 }, false)).toThrow('igual a total')
    expect(store.set('codex', 'sessao', { completed: 79, status: 'paused' }, false)).toMatchObject({ label: 'Estornos', status: 'paused', completed: 79 })
    expect(store.set('codex', 'sessao', { label: 'Outra missão', completed: 0, total: 3 }, true)).toMatchObject({ status: 'active', completed: 0, total: 3 })
  })
  it('rejeita números inválidos e campos desconhecidos sem alterar os dados', () => {
    const { file, store } = setup()
    store.set('codex', 'sessao', input, true)
    const original = readFileSync(file, 'utf8')
    for (const patch of [
      { total: 0 }, { total: 1.5 }, { completed: -1 }, { completed: 81 }, { completed: '13' },
      { completed: NaN }, { total: Infinity }, { total: Number.MAX_SAFE_INTEGER + 1 },
      { label: ' ' }, { label: 'a'.repeat(101) }, { unit: '' }, { unit: 1 },
      { status: 'done' }, { status: null }, { status: 'completed' }, { increment: 1 }, { updatedAt: 1 }
    ]) expect(() => store.set('codex', 'sessao', patch, false)).toThrow()
    expect(readFileSync(file, 'utf8')).toBe(original)
    expect(() => store.set('codex', 'ausente', { completed: 1 }, false)).toThrow('PUT')
    expect(() => missionProgress(null)).toThrow()
  })
  it('preserva arquivos ilegíveis e não confirma atualizações que falharam ao salvar', () => {
    const { file, store } = setup()
    writeFileSync(file, '{corrompido')
    expect(() => store.get('codex', 'sessao')).toThrow()
    expect(() => store.set('codex', 'sessao', input, true)).toThrow()
    expect(readFileSync(file, 'utf8')).toBe('{corrompido')
    rmSync(file)
    store.set('codex', 'sessao', input, true)
    rmSync(file)
    mkdirSync(file)
    expect(() => store.set('codex', 'sessao', { completed: 13 }, false)).toThrow()
    expect(store.get('codex', 'sessao')?.completed).toBe(12)
  })
})

describe('descoberta da capacidade pelo agente', () => {
  it('informa o endpoint próprio, retomada e limites sem inventar progresso', () => {
    expect(agentMissionProgressNote(null, 'agente')).toBe('')
    const note = agentMissionProgressNote({ port: 12345, token: 'token-teste' }, 'agente real')
    expect(note).toContain('http://127.0.0.1:12345/agents/agente%20real/progress')
    expect(note).toContain('Authorization: Bearer token-teste')
    expect(note).toContain('Comece cada rodada com GET')
    expect(note).toContain('Reutilize o objeto das rodadas anteriores')
    expect(note).toContain('Nunca invente ou estime contagens')
    expect(note).toContain('Encerrar a resposta ou uma execução agendada não encerra a missão')
    expect(note).toContain('Em Modo Plano, apenas consulte')
  })
})
