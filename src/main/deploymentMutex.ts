import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { DeployOperation, DeploySnapshot } from '../shared/deploy'
import type { DeploymentLockClaim, DeploymentLockScope, SharedDeploymentLock } from '../shared/deploymentLocks'

export interface Reservation {
  root: string
  server: string
  claim: DeploymentLockClaim
  phase: 'reserved' | 'uncertain' | 'running' | 'releasing'
  operationId?: string
  renewedAt: number
  baseline?: string
  engineSession?: string
}
interface State { sourceId: string; reservations: Reservation[] }
const releaseSignature = (snapshot: DeploySnapshot, tag: string): string => {
  const release = snapshot.current?.tag === tag ? snapshot.current : snapshot.releases.find((entry) => entry.tag === tag)
  return createHash('sha256').update(JSON.stringify(release ? {
    status: release.status, updated: release.updated_at, attempt: release.last_attempt,
    phases: Object.keys(release.phases ?? {}).sort().map((key) => [key, release.phases[key].status, release.phases[key].started_at, release.phases[key].completed_at, release.phases[key].failed_at])
  } : null)).digest('hex')
}
export interface DeploymentMutexBackend {
  connection(): { url: string; workspaceId: string } | null
  acquire(claim: DeploymentLockClaim): Promise<SharedDeploymentLock>
  renew(claim: DeploymentLockClaim): Promise<unknown>
  release(claim: DeploymentLockClaim): Promise<unknown>
  get(scope: DeploymentLockScope): Promise<SharedDeploymentLock | null>
  inspect(root: string): Promise<DeploySnapshot>
  isEngineIdle?(root: string): Promise<boolean>
}

/** Reserva durável: nem reinício do app nem perda de heartbeat autorizam outro deploy. */
export class DeploymentMutex {
  private state: State
  private ticking = false
  private errors = new Map<string, string>()
  private dispatching = new Set<string>()
  private stopped = false
  private monitor = 0
  constructor(private file: string, private backend: DeploymentMutexBackend) {
    try {
      this.state = JSON.parse(readFileSync(file, 'utf8')) as State
      // O processo novo não tem prova do término das operações do processo anterior.
      for (const reservation of this.state.reservations) if (reservation.phase !== 'releasing') reservation.phase = 'uncertain'
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      this.state = { sourceId: randomUUID(), reservations: [] }
    }
    this.persist()
  }
  private persist() {
    mkdirSync(path.dirname(this.file), { recursive: true })
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.state), { mode: 0o600 })
    renameSync(`${this.file}.tmp`, this.file)
  }
  start() { this.stopped = false }
  stop() { this.stopped = true; this.monitor++ }
  private compatible(reservation: Reservation) {
    const connection = this.backend.connection()
    return connection?.url === reservation.server && connection.workspaceId === reservation.claim.workspaceId
  }
  private remove(reservation: Reservation) {
    this.state.reservations = this.state.reservations.filter((entry) => entry !== reservation)
    this.errors.delete(reservation.claim.id)
    this.persist()
  }
  private async release(reservation: Reservation) {
    reservation.phase = 'releasing'
    this.persist()
    if (!this.compatible(reservation)) return
    await this.backend.release(reservation.claim)
    this.remove(reservation)
  }
  async reserve(root: string, scope: Omit<DeploymentLockScope, 'workspaceId'>, kind: 'script' | 'console', tag: string): Promise<Reservation> {
    if (this.stopped) throw new Error('O Ovseer está encerrando. Nenhum novo deploy foi iniciado.')
    const connection = this.backend.connection()
    if (!connection) throw new Error('Conecte sua conta do Ovseer e selecione um workspace antes de fazer deploy. A reserva compartilhada é obrigatória.')
    for (const pending of this.state.reservations.filter((entry) => entry.root === root)) {
      if (pending.phase === 'uncertain' && !this.dispatching.has(pending.claim.id) && this.compatible(pending)) {
        const remote = await this.backend.get(pending.claim)
        if (remote?.id !== pending.claim.id) { this.remove(pending); continue }
      }
      throw new Error('Este projeto tem uma reserva pendente no Ovseer. Confirme o término ou libere a trava antes de iniciar outro deploy.')
    }
    const reservation: Reservation = { root, server: connection.url, phase: 'reserved', renewedAt: Date.now(), claim: {
      ...scope, workspaceId: connection.workspaceId, id: randomUUID(), token: randomBytes(32).toString('hex'),
      sourceId: this.state.sourceId, machine: os.hostname(), projectName: path.basename(root), kind, tag
    } }
    // Guarda a prova antes da requisição: uma resposta perdida pode ter adquirido a reserva no servidor.
    this.state.reservations.push(reservation)
    this.persist()
    try { await this.backend.acquire(reservation.claim); return reservation }
    catch (error) {
      try { await this.release(reservation) } catch { /* permanece na fila para liberar quando a conexão voltar */ }
      throw error
    }
  }
  async abortBeforeDispatch(reservation: Reservation) { await this.release(reservation) }
  async dispatch(reservation: Reservation, execute: () => Promise<DeployOperation>): Promise<DeployOperation> {
    try {
      if (!this.compatible(reservation)) throw new Error('A conta ou o workspace mudou. Gere outro plano de deploy.')
      const before = await this.backend.inspect(reservation.root)
      if (before.console !== 'ready' || before.operation) throw new Error('O motor de deploy está indisponível ou já tem uma operação ativa. Nenhum novo deploy foi iniciado.')
      reservation.baseline = releaseSignature(before, reservation.claim.tag)
      reservation.engineSession = before.engineSession
      await this.backend.renew(reservation.claim)
      if (this.stopped) throw new Error('O Ovseer está encerrando. Nenhum novo deploy foi iniciado.')
      reservation.renewedAt = Date.now()
    } catch (error) {
      try { await this.release(reservation) } catch { /* ainda não houve despacho; liberação fica pendente */ }
      throw error
    }
    reservation.phase = 'uncertain'
    this.persist()
    this.dispatching.add(reservation.claim.id)
    try {
      const operation = await execute()
      reservation.operationId = operation.operation_id
      reservation.phase = 'running'
      this.persist()
      return operation
    } catch (error) {
      // A requisição pode ter começado o deploy mesmo sem devolver resposta. Não libera por suposição.
      this.persist()
      throw error
    } finally { this.dispatching.delete(reservation.claim.id) }
  }
  async tick() {
    if (this.ticking || this.stopped) return
    const monitor = this.monitor
    this.ticking = true
    try {
      for (const reservation of [...this.state.reservations]) {
        if (this.stopped || monitor !== this.monitor) return
        if (!this.compatible(reservation)) continue
        try {
          if (reservation.phase === 'releasing') { await this.release(reservation); continue }
          let renew = reservation.phase === 'reserved'
          if (!renew) {
            const phase = reservation.phase, operationId = reservation.operationId
            const snapshot = await this.backend.inspect(reservation.root)
            if (this.stopped || monitor !== this.monitor || !this.state.reservations.includes(reservation) || phase !== reservation.phase || operationId !== reservation.operationId) continue
            if (snapshot.console !== 'ready') continue
            if (snapshot.operation?.release_tag === reservation.claim.tag && (!reservation.operationId || snapshot.operation.operation_id === reservation.operationId)) {
              if (reservation.phase !== 'running') {
                reservation.phase = 'running'; reservation.operationId = snapshot.operation.operation_id; this.persist()
              }
              renew = true
            } else if (!snapshot.operation && reservation.operationId && reservation.engineSession
              && reservation.engineSession === snapshot.engineSession && reservation.claim.kind === 'console'
              && await this.backend.isEngineIdle?.(reservation.root)) {
              // O mesmo processo aceitou a operação e já a encerrou. Isso também cobre falhas
              // anteriores à criação da release, que não deixam estado final no histórico.
              if (this.stopped || monitor !== this.monitor || !this.state.reservations.includes(reservation) || phase !== reservation.phase || operationId !== reservation.operationId) continue
              await this.release(reservation); continue
            } else if (reservation.phase === 'running' && !snapshot.operation) {
              const release = snapshot.current?.tag === reservation.claim.tag ? snapshot.current : snapshot.releases.find((entry) => entry.tag === reservation.claim.tag)
              if (release && releaseSignature(snapshot, reservation.claim.tag) !== reservation.baseline
                && ['completed', 'critical_passed', 'failed', 'cancelled', 'canceled'].includes(release.status)) {
                await this.release(reservation); continue
              }
            }
          }
          if (renew && Date.now() - reservation.renewedAt >= 10000) {
            await this.backend.renew(reservation.claim)
            reservation.renewedAt = Date.now()
            this.errors.delete(reservation.claim.id)
          }
        } catch (error) {
          const message = (error as Error).message
          if (this.errors.get(reservation.claim.id) !== message) console.error('Reserva de deploy mantida no Ovseer:', message)
          this.errors.set(reservation.claim.id, message)
        }
      }
    } finally { this.ticking = false }
  }
  forgetReleased(root: string, id: string) {
    for (const reservation of [...this.state.reservations]) if (reservation.root === root && reservation.claim.id === id) this.remove(reservation)
  }
}
