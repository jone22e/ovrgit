import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { CliProvider } from '../shared/types'
import { missionProgress, MissionProgressValidationError, type AgentMissionProgress } from '../shared/agentMissionProgress'

/** A sessão permanece a mesma ao reabrir a conversa; o uid da janela não. */
export class AgentMissionProgressStore {
  private entries: Record<string, AgentMissionProgress> | undefined
  constructor(private readonly filename: string) {}

  private load(): Record<string, AgentMissionProgress> {
    if (this.entries) return this.entries
    if (!existsSync(this.filename)) return this.entries = {}
    const data = JSON.parse(readFileSync(this.filename, 'utf8'))
    if (data?.version !== 1 || !data.entries || typeof data.entries !== 'object' || Array.isArray(data.entries)) throw new Error('Arquivo de progresso inválido.')
    const entries: Record<string, AgentMissionProgress> = {}
    for (const [key, raw] of Object.entries(data.entries)) {
      const identity = JSON.parse(key)
      if (!Array.isArray(identity) || identity.length !== 2 || !['codex', 'claude', 'agy', 'ollama'].includes(identity[0]) || typeof identity[1] !== 'string' || !identity[1]) throw new Error('Sessão de progresso inválida.')
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Progresso salvo inválido.')
      const { updatedAt, ...input } = raw as AgentMissionProgress
      if (!Number.isSafeInteger(updatedAt) || updatedAt < 0) throw new Error('Data de progresso inválida.')
      entries[key] = missionProgress(input, undefined, updatedAt)
    }
    return this.entries = entries
  }

  private key(provider: CliProvider, sessionId: string): string {
    if (!sessionId) throw new MissionProgressValidationError('A conversa precisa ter uma sessão.')
    return JSON.stringify([provider, sessionId])
  }

  get(provider: CliProvider, sessionId: string): AgentMissionProgress | null {
    const value = this.load()[this.key(provider, sessionId)]
    return value ? { ...value } : null
  }

  set(provider: CliProvider, sessionId: string, input: unknown, replace: boolean): AgentMissionProgress {
    const key = this.key(provider, sessionId)
    const entries = this.load()
    if (!replace && !entries[key]) throw new MissionProgressValidationError('Crie o progresso com PUT antes de usar PATCH.')
    const value = missionProgress(input, replace ? undefined : entries[key])
    this.save({ ...entries, [key]: value })
    return { ...value }
  }

  remove(provider: CliProvider, sessionId: string): void {
    const entries = { ...this.load() }
    delete entries[this.key(provider, sessionId)]
    this.save(entries)
  }

  private save(entries: Record<string, AgentMissionProgress>): void {
    mkdirSync(path.dirname(this.filename), { recursive: true })
    const temporary = `${this.filename}.${randomUUID()}.tmp`
    try {
      writeFileSync(temporary, JSON.stringify({ version: 1, entries }), { mode: 0o600 })
      renameSync(temporary, this.filename)
      this.entries = entries
    } finally {
      rmSync(temporary, { force: true })
    }
  }
}
