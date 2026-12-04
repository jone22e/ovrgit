import { describe, expect, it } from 'vitest'
import { deploymentForUpload, emptyDeploymentFeed, type DeploymentFeed } from '../src/shared/deploymentFeed'
import type { DeploymentRecord } from '../src/shared/deployments'
import type { DeployOverviewEntry } from '../src/shared/deploy'
import { deployOverviewRows } from '../src/shared/deployOverviewRows'

const now = Date.parse('2026-11-30T17:00:00Z')
const record = (id = 'remote'): DeploymentRecord => ({
  id, sourceId: 'source', revision: 1, workspaceId: 'workspace', project: 'flexi2', machine: 'PC-do-Maciel',
  publisherId: 'maciel', publisherName: 'Maciel', kind: 'console', active: true,
  observedAt: new Date(now).toISOString(), receivedAt: new Date(now).toISOString(),
  steps: [{ id: 'tests', title: 'Testes', phases: ['tests'] }],
  release: { tag: 'aws-v1', status: 'running', phases: { tests: { status: 'running', started_at: new Date(now - 5000).toISOString() } } }
})
const feed = (records: DeploymentRecord[]): DeploymentFeed => ({
  ...emptyDeploymentFeed(), configured: true, live: true, records, serverTime: new Date(now).toISOString(), fetchedAt: now
})
const local = (): DeployOverviewEntry => ({
  root: '/outro-caminho/flexi2',
  manifest: { ovseer: 'deploy', version: 1, kind: 'script', name: 'Deploy', command: 'make deploy', steps: [{ id: 'tests', title: 'Testes', phases: ['tests'] }] },
  snapshot: { console: 'ready', origin: '', lockSupported: false, expectedTests: 0, releases: [], operation: null,
    current: { tag: 'local-v1', status: 'completed', phases: {} } }
})

describe('deploys compartilhados no painel global', () => {
  it('não apresenta aprovação crítica como deploy concluído, localmente nem em outro computador', () => {
    const entry = local()
    entry.snapshot.current!.status = 'critical_passed'
    expect(deployOverviewRows([entry], feed([]), now)[0]).toMatchObject({ label: 'Conclusão dos workers pendente', tone: 'idle' })
    const partial = record()
    partial.active = false
    partial.release.status = 'critical_passed'
    expect(deployOverviewRows([], feed([partial]), now)[0]).toMatchObject({ label: 'Conclusão dos workers pendente', tone: 'idle' })
  })
  it('reenvia o histórico antigo da fila sem anunciar uma execução atual', () => {
    expect(deploymentForUpload(record(), now + 31000).active).toBe(false)
    expect(deploymentForUpload(record(), now + 5000).active).toBe(true)
    expect(deploymentForUpload(record(), now + 31000).release.status).toBe('running')
  })
  it('mostra quem está executando em outro computador, mesmo sem projeto local', () => {
    const row = deployOverviewRows([], feed([record()]), now)[0]
    expect(row).toMatchObject({ root: null, active: true, publisher: 'Maciel', machine: 'PC-do-Maciel', project: 'flexi2', label: 'Em execução' })
    expect(row.steps[0].startedAt).toBe(new Date(now - 5000).toISOString())
  })
  it('não associa projetos pelo nome e só elimina duplicação por identificador confirmado', () => {
    const shared = feed([record('own'), record('remote')])
    shared.records[0].release.tag = 'local-v1'
    expect(deployOverviewRows([local()], shared, now)).toHaveLength(3)
    shared.localRecordIds['/outro-caminho/flexi2'] = 'own'
    const rows = deployOverviewRows([local()], shared, now)
    expect(rows).toHaveLength(2)
    expect(rows.filter((row) => row.active)).toHaveLength(1)
    expect(rows.find((row) => row.root)?.publisher).toBe('Maciel')
    const next = local()
    next.snapshot.current!.tag = 'next-v2'
    expect(deployOverviewRows([next], shared, now)).toHaveLength(3)
    expect(deployOverviewRows([next], shared, now).find((row) => row.root)?.publisher).toBe('')
  })
  it('retira dos ativos se o sinal envelhece ou a conexão cai, sem inventar um resultado', () => {
    const shared = feed([record()])
    expect(deployOverviewRows([], shared, now + 31000)[0]).toMatchObject({ active: false, unknown: true, failed: false, label: 'Sem confirmação recente' })
    shared.live = false
    expect(deployOverviewRows([], shared, now)[0].active).toBe(false)
    shared.records[0].active = false
    shared.records[0].release.status = 'completed'
    expect(deployOverviewRows([], shared, now)[0]).toMatchObject({ active: false, unknown: false, label: 'Concluído' })
  })
  it('usa a referência do servidor mesmo que o relógio do observador esteja adiantado', () => {
    const shared = feed([record()])
    shared.fetchedAt = now + 5 * 3600000
    expect(deployOverviewRows([], shared, shared.fetchedAt + 10000)[0].active).toBe(true)
    expect(deployOverviewRows([], shared, shared.fetchedAt + 31000)[0].active).toBe(false)
  })
})
