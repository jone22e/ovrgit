import type { DeploymentInput, DeploymentRecord } from './deployments'
import type { SharedDeploymentLock } from './deploymentLocks'

export interface DeploymentFeed {
  version: number
  configured: boolean
  live: boolean
  records: DeploymentRecord[]
  locks: SharedDeploymentLock[]
  localRecordIds: Record<string, string>
  serverTime: string | null
  fetchedAt: number
  error?: string
}

export const emptyDeploymentFeed = (): DeploymentFeed => ({
  version: 0, configured: false, live: false, records: [], locks: [], localRecordIds: {}, serverTime: null, fetchedAt: 0
})

/** Reenviar uma observação antiga da fila não renova a confirmação de execução. */
export function deploymentForUpload(input: DeploymentInput, now = Date.now()): DeploymentInput {
  const age = now - Date.parse(input.observedAt)
  return { ...input, active: input.active && Number.isFinite(age) && age >= 0 && age <= 30_000 }
}

/** O relógio do servidor é a referência; o computador que observa pode ter outro horário. */
export function sharedDeploymentActive(record: DeploymentRecord, feed: DeploymentFeed, now: number): boolean {
  if (!record.active || !feed.live || !feed.serverTime) return false
  const serverNow = Date.parse(feed.serverTime) + Math.max(0, now - feed.fetchedAt)
  const age = serverNow - Date.parse(record.receivedAt)
  return Number.isFinite(age) && age >= 0 && age <= 30_000
}

export function sharedLockStale(lock: SharedDeploymentLock, feed: DeploymentFeed, now: number): boolean {
  if (!feed.live || !feed.serverTime || lock.stale) return true
  const age = Date.parse(feed.serverTime) + Math.max(0, now - feed.fetchedAt) - Date.parse(lock.heartbeatAt)
  return !Number.isFinite(age) || age < 0 || age > 30000
}
