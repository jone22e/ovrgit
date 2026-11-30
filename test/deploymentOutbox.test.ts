import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DeploymentOutbox } from '../src/main/deploymentOutbox'
import type { DeploymentInput } from '../src/shared/deployments'

const dirs: string[] = []
const file = () => { const dir = mkdtempSync(path.join(tmpdir(), 'deploy-outbox-')); dirs.push(dir); return path.join(dir, 'queue.json') }
const input = (id = 'a'.repeat(64), status = 'running'): Omit<DeploymentInput, 'sourceId' | 'revision'> => ({
  id, workspaceId: 'workspace', project: 'Projeto', machine: 'Mac', kind: 'script', active: status === 'running',
  observedAt: new Date().toISOString(), steps: [{ id: 'build', title: 'Build', phases: ['build'] }],
  release: { tag: 'v1', status, phases: {} }
})
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('fila durável de deploys', () => {
  it('recupera a última revisão após falha de rede/reinício, sem duplicar a execução', async () => {
    const location = file()
    const queue = new DeploymentOutbox(location)
    const first = queue.enqueue('server-a', input())
    const final = queue.enqueue('server-a', input(undefined, 'completed'))
    expect(final.revision).toBeGreaterThan(first.revision)
    await expect(queue.flush(() => 'server-a', async () => { throw new Error('offline') })).rejects.toThrow('offline')
    const restarted = new DeploymentOutbox(location)
    expect(restarted.sourceId).toBe(queue.sourceId)
    const sent: DeploymentInput[] = []
    await restarted.flush(() => 'server-a', async (record) => { sent.push(record) })
    expect(sent).toEqual([final])
    await new DeploymentOutbox(location).flush(() => 'server-a', async () => { throw new Error('já confirmado') })
  })
  it('não apaga uma atualização que chegou enquanto a anterior era transmitida', async () => {
    const queue = new DeploymentOutbox(file())
    queue.enqueue('server-a', input())
    await queue.flush(() => 'server-a', async () => { queue.enqueue('server-a', input(undefined, 'failed')) })
    const sent: DeploymentInput[] = []
    await queue.flush(() => 'server-a', async (record) => { sent.push(record) })
    expect(sent[0].release.status).toBe('failed')
  })
  it('isola filas por servidor, workspace e conta e revalida o destino entre envios', async () => {
    const queue = new DeploymentOutbox(file())
    queue.enqueue('a', input())
    queue.enqueue('a', input('b'.repeat(64)))
    queue.enqueue('b', input('c'.repeat(64)))
    let destination = 'a'
    const sent: string[] = []
    await queue.flush(() => destination, async (record) => { sent.push(record.id); destination = 'b' })
    expect(sent).toEqual(['a'.repeat(64), 'c'.repeat(64)])
    await queue.flush(() => 'a', async (record) => { sent.push(record.id) })
    expect(sent.at(-1)).toBe('b'.repeat(64))
  })
})
