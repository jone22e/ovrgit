import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { DeploymentInput } from '../shared/deployments'

interface State {
  sourceId: string
  revision: number
  pending: Record<string, { destination: string; input: DeploymentInput }>
}

/** Persiste antes de transmitir; mantém a versão mais recente de cada execução. */
export class DeploymentOutbox {
  private state: State
  private sending = false
  constructor(private file: string) {
    try { this.state = JSON.parse(readFileSync(file, 'utf8')) as State }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      this.state = { sourceId: randomUUID(), revision: 0, pending: {} }
      this.persist()
    }
  }
  get sourceId() { return this.state.sourceId }
  private persist() {
    mkdirSync(path.dirname(this.file), { recursive: true })
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.state), { mode: 0o600 })
    renameSync(`${this.file}.tmp`, this.file)
  }
  enqueue(destination: string, input: Omit<DeploymentInput, 'sourceId' | 'revision'>) {
    this.state.revision = Math.max(Date.now(), this.state.revision + 1)
    const record = { ...input, sourceId: this.sourceId, revision: this.state.revision }
    this.state.pending[`${destination}:${input.id}`] = { destination, input: record }
    this.persist()
    return record
  }
  async flush(destination: () => string | null, send: (input: DeploymentInput) => Promise<unknown>) {
    if (this.sending) return
    this.sending = true
    try {
      for (const [key, pending] of Object.entries(this.state.pending)) {
        if (pending.destination !== destination()) continue
        await send(pending.input)
        if (this.state.pending[key]?.input.revision === pending.input.revision) {
          delete this.state.pending[key]
          this.persist()
        }
      }
    } finally { this.sending = false }
  }
}
