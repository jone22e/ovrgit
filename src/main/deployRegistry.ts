import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import { getSettings } from './settings'
import { overview } from './deploy'
import { deploymentConnection, deploymentDestination, listDeployments, recordDeployment } from './ovseer'
import { DeploymentOutbox } from './deploymentOutbox'
import { DeploymentStream } from './deploymentStream'
import { emptyDeploymentFeed, type DeploymentFeed } from '../shared/deploymentFeed'
import { onScriptDeploymentChanged } from './deployScript'
import type { DeployRelease } from '../shared/deploy'
import type { DeploymentInput } from '../shared/deployments'

// Só metadados de andamento: comandos, tokens e logs completos permanecem locais.
export function registryRelease(release: DeployRelease): DeploymentInput['release'] {
  const { tag, status, target, commit, created_at, updated_at, failure_phase, failure_detail, last_attempt } = release
  const tail = (text: string | undefined) => text?.slice(-10000)
  return { tag, status, target, commit, created_at, updated_at, failure_phase, failure_detail: tail(failure_detail),
    last_attempt: last_attempt ? { ...last_attempt, error: tail(last_attempt.error) } : last_attempt,
    phases: Object.fromEntries(Object.entries(release.phases ?? {}).map(([id, phase]) => [id, {
      status: phase.status, started_at: phase.started_at, completed_at: phase.completed_at,
      failed_at: phase.failed_at, error: tail(phase.error),
      ...(phase.result ? { result: Object.fromEntries(['total', 'passed', 'failed'].flatMap((key) =>
        typeof phase.result![key] === 'number' ? [[key, phase.result![key]]] : [])) } : {})
    }])) }
}

let stop: (() => void) | null = null
let stream: DeploymentStream | null = null
export const deployRegistryState = (): DeploymentFeed => stream?.snapshot() ?? emptyDeploymentFeed()
export async function refreshDeployRegistry(): Promise<void> { await stream?.refresh() }
export function syncDeployRegistryConnection() { stream?.configure(deploymentConnection()) }

/** A coleta vive no processo principal, independente da janela/projeto selecionado. */
export function startDeployRegistry(notify: (state: DeploymentFeed) => void = () => {}) {
  stop?.()
  const outbox = new DeploymentOutbox(path.join(app.getPath('userData'), 'deployment-outbox.json'))
  const feed = new DeploymentStream(listDeployments, notify)
  stream = feed
  const sent = new Map<string, { content: string; at: number }>()
  let loading = false
  let queued = false
  let stopped = false
  let lastError = ''
  const collect = async () => {
    if (loading) { queued = true; return }
    loading = true
    try {
      do {
        queued = false
        const destination = deploymentDestination()
        const workspaceId = getSettings().ovseerWorkspaceId
        if (!destination || !workspaceId || stopped) return
        const projects = await overview()
        // Configurações/login podem ter mudado enquanto consultávamos os consoles.
        if (destination !== deploymentDestination() || stopped) return
        const localRecordIds: Record<string, string> = {}
        for (const { root, manifest, snapshot } of projects) {
          if (snapshot.console !== 'ready') continue
          const releases = new Map(snapshot.releases.filter((release) => release.phases).map((release) => [release.tag, release]))
          if (snapshot.current) releases.set(snapshot.current.tag, snapshot.current)
          for (const release of releases.values()) {
            const id = createHash('sha256').update(JSON.stringify([destination, outbox.sourceId, root, release.tag])).digest('hex')
            if (release.tag === snapshot.current?.tag) localRecordIds[root] = id
            const active = snapshot.operation?.release_tag === release.tag
            const content = { project: path.basename(root), machine: os.hostname(), kind: manifest.kind,
              steps: manifest.steps, release: registryRelease(release), active }
            const serialized = JSON.stringify(content)
            const previous = sent.get(id)
            if (previous?.content === serialized && (!active || Date.now() - previous.at < 10000)) continue
            outbox.enqueue(destination, { ...content, id, workspaceId, observedAt: new Date().toISOString() })
            sent.set(id, { content: serialized, at: Date.now() })
          }
        }
        feed.setLocalRecords(localRecordIds)
        await outbox.flush(deploymentDestination, recordDeployment)
        lastError = ''
      } while (queued && !stopped)
    } catch (error) {
      const message = (error as Error).message
      if (lastError !== message) console.error('Registro compartilhado de deploys (atualização guardada para reenvio):', message)
      lastError = message
    } finally { loading = false }
  }
  const off = onScriptDeploymentChanged(() => { void collect() })
  const tick = () => { feed.configure(deploymentConnection()); void collect() }
  const timer = setInterval(tick, 2000)
  timer.unref()
  tick()
  stop = () => { stopped = true; off(); clearInterval(timer); feed.stop() }
}

export function stopDeployRegistry() { stop?.(); stop = null }
