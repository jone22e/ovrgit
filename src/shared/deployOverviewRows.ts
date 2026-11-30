import {
  buildDeploySteps, isLiveRelease, isSuccessfulRelease, releaseFailure, releaseStatusLabel,
  type DeployOverviewEntry, type DeployRelease, type DeploySnapshot
} from './deploy'
import { sharedDeploymentActive, type DeploymentFeed } from './deploymentFeed'
import type { DeploymentRecord } from './deployments'

function recordRelease(record: DeploymentRecord): DeployRelease {
  const { last_attempt, ...release } = record.release
  const status = last_attempt?.status
  return { ...release, last_attempt: last_attempt && (status === 'running' || status === 'failed' || status === 'completed')
    ? { ...last_attempt, status } : null }
}

export function deployOverviewRows(local: DeployOverviewEntry[], feed: DeploymentFeed, now: number) {
  const recordsById = new Map(feed.records.map((record) => [record.id, record]))
  const localRecord = (root: string, tag: string | undefined) => {
    const record = recordsById.get(feed.localRecordIds[root])
    return record?.release.tag === tag ? record : undefined
  }
  const localIds = new Set(local.flatMap(({ root, snapshot }) => {
    const record = localRecord(root, snapshot.current?.tag)
    return record ? [record.id] : []
  }))
  const localRows = local.map(({ root, manifest, snapshot }) => {
    const record = localRecord(root, snapshot.current?.tag)
    return {
      id: root, root: root as string | null, project: root.split(/[/\\]/).filter(Boolean).pop() ?? root,
      manifestName: manifest.name, snapshot: snapshot as DeploySnapshot | null,
      release: snapshot.current, steps: buildDeploySteps(manifest, snapshot.current),
      active: !!snapshot.operation, unknown: false, shared: false,
      publisher: record?.publisherName ?? '', machine: record?.machine ?? '', receivedAt: record?.receivedAt,
      target: manifest.kind === 'script' ? manifest.targets?.find((item) => item.id === snapshot.current?.target)?.title ?? snapshot.current?.target : snapshot.current?.target
    }
  })
  const remoteRows = feed.records.filter((record) => !localIds.has(record.id)).map((record) => {
    const release = recordRelease(record)
    const active = sharedDeploymentActive(record, feed, now)
    return {
      id: `shared:${record.id}`, root: null as string | null, project: record.project,
      manifestName: 'Deploy', snapshot: null as DeploySnapshot | null,
      release, steps: buildDeploySteps(record, release), active,
      unknown: record.active && !active || !record.active && isLiveRelease(release), shared: true,
      publisher: record.publisherName, machine: record.machine, receivedAt: record.receivedAt,
      target: release.target
    }
  })
  return [...localRows, ...remoteRows].map((row) => {
    const failed = !row.active && !row.unknown && row.release?.status === 'failed'
    const label = row.active ? 'Em execução'
      : row.unknown ? 'Sem confirmação recente'
      : row.snapshot?.console === 'error' ? 'Erro na consulta'
      : row.snapshot?.console === 'starting' ? 'Console iniciando'
      : row.snapshot?.console === 'stopped' ? 'Console parado'
      : failed ? 'Falhou'
      : isSuccessfulRelease(row.release) ? 'Concluído'
      : isLiveRelease(row.release) ? 'Sem operação ativa'
      : row.release ? releaseStatusLabel(row.release.status) : 'Nenhum deploy'
    return { ...row, failed, label,
      tone: row.active ? 'running' : failed ? 'failed' : isSuccessfulRelease(row.release) ? 'done' : 'idle',
      stage: row.steps.find((step) => step.status === 'running'),
      done: row.steps.filter((step) => step.status === 'completed' || step.status === 'skipped').length,
      failure: releaseFailure(row.release, row.steps)
    }
  }).sort((a, b) => {
    const priority = (row: { active: boolean; failed: boolean }) => row.active ? 0 : row.failed ? 1 : 2
    const updated = (row: { release: DeployRelease | null }) => Date.parse(row.release?.updated_at ?? row.release?.created_at ?? '') || 0
    return priority(a) - priority(b) || updated(b) - updated(a) || a.project.localeCompare(b.project)
  })
}
