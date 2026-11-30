import { emptyDeploymentFeed, type DeploymentFeed } from '../shared/deploymentFeed'
import type { DeploymentRecord } from '../shared/deployments'
import type { SharedDeploymentLock } from '../shared/deploymentLocks'

export interface DeploymentConnection {
  key: string
  url: string
  token: string
  workspaceId: string
}
export interface DeploymentList { deployments: DeploymentRecord[]; locks?: SharedDeploymentLock[]; serverTime: string }

/** Um canal por conta/workspace. Credenciais só atravessam o primeiro frame autenticado. */
export class DeploymentStream {
  private state = emptyDeploymentFeed()
  private connection: DeploymentConnection | null = null
  private generation = 0
  private socket: WebSocket | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
  private deadline: ReturnType<typeof setTimeout> | null = null
  private loading = false
  private queued = false
  private ready = false

  constructor(
    private load: (workspaceId: string) => Promise<DeploymentList>,
    private notify: (state: DeploymentFeed) => void,
    private createSocket: (url: string) => WebSocket = (url) => new WebSocket(url)
  ) {}

  snapshot() { return this.state }
  private update(patch: Partial<DeploymentFeed>) {
    this.state = { ...this.state, ...patch, version: this.state.version + 1 }
    this.notify(this.state)
  }
  setLocalRecords(ids: Record<string, string>) {
    if (JSON.stringify(ids) !== JSON.stringify(this.state.localRecordIds)) this.update({ localRecordIds: ids })
  }
  configure(connection: DeploymentConnection | null) {
    if (connection?.key === this.connection?.key) return
    this.disconnect()
    this.connection = connection
    this.update({ ...emptyDeploymentFeed(), configured: !!connection })
    if (connection) this.connect()
  }
  private disconnect() {
    this.generation++
    this.ready = false
    if (this.retry) clearTimeout(this.retry)
    if (this.deadline) clearTimeout(this.deadline)
    this.retry = this.deadline = null
    const socket = this.socket
    this.socket = null
    socket?.close()
  }
  stop() {
    this.disconnect()
    this.connection = null
    this.update({ live: false })
  }
  private connect() {
    const connection = this.connection
    if (!connection) return
    const generation = ++this.generation
    const current = () => generation === this.generation
    try {
      const url = new URL('/api/deployments/ws', connection.url)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      const socket = this.createSocket(url.toString())
      this.socket = socket
      this.deadline = setTimeout(() => socket.close(), 10000)
      socket.onopen = () => {
        if (current()) socket.send(JSON.stringify({ type: 'auth', token: connection.token, workspaceId: connection.workspaceId }))
      }
      socket.onmessage = (event) => {
        if (!current()) return
        try {
          const message = JSON.parse(String(event.data))
          if (message.type === 'ready') {
            if (this.deadline) clearTimeout(this.deadline)
            this.deadline = null
            this.ready = true
            void this.refresh(generation)
          } else if (message.type === 'changed') void this.refresh(generation)
        } catch { socket.close() }
      }
      socket.onerror = () => socket.close()
      socket.onclose = () => {
        if (!current()) return
        if (this.deadline) clearTimeout(this.deadline)
        this.deadline = null
        this.ready = false
        this.update({ live: false, error: this.state.error || 'Reconectando ao registro compartilhado…' })
        this.retry = setTimeout(() => this.connect(), 2000)
      }
    } catch {
      this.update({ live: false, error: 'Não foi possível conectar ao registro compartilhado.' })
      this.retry = setTimeout(() => this.connect(), 2000)
    }
  }
  async refresh(generation = this.generation) {
    if (this.loading) { this.queued = true; return }
    if (!this.connection || !this.ready || !this.socket || this.socket.readyState !== 1) return
    this.loading = true
    try {
      do {
        this.queued = false
        const workspaceId = this.connection.workspaceId
        const result = await this.load(workspaceId)
        if (generation !== this.generation || !this.ready) return
        if (!Number.isFinite(Date.parse(result.serverTime))) throw new Error('Atualize o Ovseer Web para sincronizar os deploys.')
        if (!this.queued) this.update({ records: result.deployments, locks: result.locks ?? [], live: true, serverTime: result.serverTime, fetchedAt: Date.now(), error: undefined })
      } while (this.queued)
    } catch (error) {
      if (generation === this.generation) {
        this.update({ live: false, error: (error as Error).message })
        this.socket?.close()
      }
    } finally {
      this.loading = false
      // Uma consulta da conta anterior não pode bloquear a primeira consulta da conta nova.
      if (this.queued) { this.queued = false; void this.refresh() }
    }
  }
}
