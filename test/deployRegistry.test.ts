import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { DeployOverviewEntry } from '../src/shared/deploy'

const state = vi.hoisted(() => ({ projects: [] as DeployOverviewEntry[], destination: 'destino', workspace: 'workspace', changed: () => {}, send: vi.fn(async () => ({})) }))
const dir = mkdtempSync(path.join(tmpdir(), 'deploy-registry-'))
vi.mock('electron', () => ({ app: { getPath: () => dir } }))
vi.mock('../src/main/settings', () => ({ getSettings: () => ({ ovseerWorkspaceId: state.workspace }) }))
vi.mock('../src/main/deploy', () => ({ overview: async () => state.projects }))
vi.mock('../src/main/ovseer', () => ({ deploymentConnection: () => null, listDeployments: vi.fn(), deploymentDestination: () => state.destination, recordDeployment: state.send }))
vi.mock('../src/main/deployScript', () => ({ onScriptDeploymentChanged: (cb: () => void) => { state.changed = cb; return () => {} } }))
const { registryRelease, startDeployRegistry, stopDeployRegistry } = await import('../src/main/deployRegistry')

const project = (root: string, kind: 'script' | 'console'): DeployOverviewEntry => ({
  root, manifest: { ovseer: 'deploy', version: 1, name: 'Deploy', kind, command: 'make deploy', start: 'make console', port: 3098,
    steps: [{ id: 'build', title: 'Build', phases: ['build'] }] },
  snapshot: { console: 'ready', origin: '', lockSupported: kind === 'console', expectedTests: 1,
    operation: { operation_id: '1', name: 'deploy', release_tag: 'v1', started_at: '', cancellable: true },
    releases: [], current: { tag: 'v1', status: 'running', phases: { build: { status: 'running', result: { passed: 1, token: 'local-secret' } } } } }
})
afterEach(() => { stopDeployRegistry(); vi.useRealTimers(); state.send.mockClear() })
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('coleta global de deploys no processo principal', () => {
  it('limita detalhes de falha sem enviar resultados arbitrários do console', () => {
    const release = registryRelease({ tag: 'v1', status: 'failed', failure_detail: 'a'.repeat(20000), phases: {
      build: { status: 'failed', error: 'b'.repeat(20000), result: { total: 12, passed: 10, failed: 2, secret: 'privado' } }
    } })
    expect(release.failure_detail).toHaveLength(10000)
    expect(release.phases.build.error).toHaveLength(10000)
    expect(release.phases.build.result).toEqual({ total: 12, passed: 10, failed: 2 })
  })
  it('registra console e script de projetos diferentes, acompanha finalização e só repete ativos no heartbeat', async () => {
    vi.useFakeTimers()
    state.projects = [project('/projeto-a', 'script'), project('/projeto-b', 'console')]
    startDeployRegistry()
    await vi.advanceTimersByTimeAsync(0)
    expect(state.send).toHaveBeenCalledTimes(2)
    expect(state.send.mock.calls.map((args: any[]) => args[0].project)).toEqual(['projeto-a', 'projeto-b'])
    expect(JSON.stringify(state.send.mock.calls)).not.toContain('local-secret')
    await vi.advanceTimersByTimeAsync(2000)
    expect(state.send).toHaveBeenCalledTimes(2)
    state.projects[0].snapshot.operation = null
    state.projects[0].snapshot.current!.status = 'failed'
    state.changed()
    await vi.advanceTimersByTimeAsync(0)
    expect(state.send).toHaveBeenCalledTimes(3)
    expect(state.send.mock.calls.at(-1)?.[0]).toMatchObject({ active: false, release: { status: 'failed' } })
    await vi.advanceTimersByTimeAsync(10000)
    expect(state.send.mock.calls.filter((args: any[]) => args[0].project === 'projeto-a')).toHaveLength(2)
    expect(state.send.mock.calls.filter((args: any[]) => args[0].project === 'projeto-b').length).toBeGreaterThan(1)
    state.projects[1].snapshot.console = 'stopped'
    const count = state.send.mock.calls.length
    await vi.advanceTimersByTimeAsync(20000)
    expect(state.send).toHaveBeenCalledTimes(count)
  })
})
