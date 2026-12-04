import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { app, shell, webContents } from 'electron'
import type { Service } from '../shared/types'
import {
  parseDeployManifest, stripAnsi, type DeployConsoleManifest, type DeployLock, type DeployManifest, type DeployOperation, type DeployOverviewEntry, type DeployPlanResult, type DeployRelease, type DeploySnapshot
} from '../shared/deploy'
import { getSettings, saveSettings } from './settings'
import * as services from './services'
import * as script from './deployScript'
import { requireCode, requireCodeAlways } from './deployAuth'
import { deploymentIdentity } from './deploymentIdentity'
import { DeploymentMutex } from './deploymentMutex'
import { DeployTestStream } from './deployTestStream'
import * as ovseer from './ovseer'
import type { DeploymentLockScope } from '../shared/deploymentLocks'

/**
 * Deploy pelo app: o repositório declara em `.ovseer/deploy.json` como o deploy dele funciona.
 * - `console`: o app sobe o console local como um serviço (reaproveitando o já cadastrado com o mesmo comando
 *   e pasta) e conversa com a API dele: releases, fases, trava compartilhada e ações. As ações exigem o token
 *   que o próprio console entrega no bootstrap e a origem dele, como a tela do console faz.
 * - `script`: o app roda o comando num pseudoterminal e acompanha as etapas pela saída (ver deployScript.ts).
 */

export const MANIFEST_FILE = '.ovseer/deploy.json'

export function readManifest(root: string): { manifest: DeployManifest | null; error?: string } {
  const file = path.join(root, MANIFEST_FILE)
  if (!existsSync(file)) return { manifest: null }
  try {
    return { manifest: parseDeployManifest(readFileSync(file, 'utf8')) }
  } catch (e) {
    return { manifest: null, error: (e as Error).message }
  }
}

function manifestOf(root: string): DeployManifest {
  const { manifest, error } = readManifest(root)
  if (!manifest) throw new Error(error ?? 'Este projeto não tem .ovseer/deploy.json.')
  return manifest
}

const originOf = (m: DeployConsoleManifest) => `http://127.0.0.1:${m.port}`

function consoleManifestOf(root: string): DeployConsoleManifest {
  const m = manifestOf(root)
  if (m.kind !== 'console') throw new Error('Este projeto faz deploy por script; não há console.')
  return m
}

/** Token de mutação por repositório, entregue pelo bootstrap do console */
const tokens = new Map<string, string>()
const testStream = new DeployTestStream((progress) => {
  for (const wc of webContents.getAllWebContents()) if (!wc.isDestroyed()) wc.send('deploy:testProgress', progress)
})
export const stopTestProgress = () => testStream.stopAll()
const plans = new Map<string, { root: string; tag: string; expiresAt: number; projectKey: string; environment: string; destination: string }>()
let mutex: DeploymentMutex | null = null
let lockTimer: ReturnType<typeof setInterval> | null = null
function deploymentMutex() {
  if (!mutex) mutex = new DeploymentMutex(path.join(app.getPath('userData'), 'deployment-reservations.json'), {
    connection: ovseer.deploymentConnection, acquire: ovseer.acquireDeployLock, renew: ovseer.renewDeployLock,
    release: ovseer.releaseDeployLock, get: ovseer.sharedDeployLock, inspect: snapshot,
    isEngineIdle: async (root) => (await engineLock(root, manifestOf(root))).status === 'free'
  })
  return mutex
}
export function startLockMonitor() {
  stopLockMonitor()
  const guard = deploymentMutex()
  guard.start()
  lockTimer = setInterval(() => { void guard.tick() }, 2000)
  lockTimer.unref()
  void guard.tick()
}
export function stopLockMonitor() { if (lockTimer) clearInterval(lockTimer); lockTimer = null; mutex?.stop() }
async function lockScope(root: string, manifest: DeployManifest): Promise<DeploymentLockScope> {
  const connection = ovseer.deploymentConnection()
  if (!connection) throw new Error('Conecte sua conta do Ovseer e selecione um workspace para confirmar a reserva de deploy.')
  return { workspaceId: connection.workspaceId, ...await deploymentIdentity(root, manifest) }
}

interface Bootstrap {
  token: string
  active_operation: DeployOperation | null
  expected_test_total: number
  releases: DeployRelease[]
}

async function request<T>(origin: string, pathname: string, init: RequestInit = {}, ms = 4000): Promise<T> {
  const signal = AbortSignal.timeout(ms)
  const readOnly = (init.method ?? 'GET') === 'GET'
  const send = () => fetch(`${origin}${pathname}`, { ...init, signal })
  let res: Response
  try {
    try { res = await send() }
    catch (error) {
      // Uma conexão local reutilizada pode cair. Só repete leituras e dentro do prazo original.
      if (!readOnly || !(error instanceof TypeError) || signal.aborted) throw error
      res = await send()
    }
  } catch (error) {
    throw new Error(readOnly
      ? 'Não foi possível consultar o console local de deploy. Confira o serviço e atualize o estado.'
      : 'Não foi possível confirmar a resposta do console local de deploy. Consulte o andamento antes de tentar novamente.', { cause: error })
  }
  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(payload.error || `Falha HTTP ${res.status}`)
  }
  return res.json() as Promise<T>
}

async function bootstrap(root: string, m: DeployConsoleManifest): Promise<Bootstrap> {
  const boot = await request<Bootstrap>(originOf(m), '/api/bootstrap', {}, 2500)
  tokens.set(root, boot.token)
  return boot
}

async function post<T>(root: string, pathname: string, body: unknown, ms = 15_000): Promise<T> {
  const m = consoleManifestOf(root)
  if (!tokens.has(root)) await bootstrap(root, m)
  const origin = originOf(m)
  return request<T>(origin, pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Deploy-Console-Token': tokens.get(root)! },
    body: JSON.stringify(body)
  }, ms)
}

// ---------- o console como serviço ----------

const samePath = (a: string, b: string) => path.resolve(a || '') === path.resolve(b || '')

function findService(root: string, m: DeployConsoleManifest): Service | undefined {
  return getSettings().services.find((s) => samePath(s.cwd, root) && s.command.trim() === m.start)
}

const proposedService = (root: string, m: DeployConsoleManifest) => ({ name: `${m.name} · ${path.basename(root)}`, command: m.start, cwd: root })

/** Serviço que sobe o console: o já cadastrado com o mesmo comando e pasta, ou um novo (a tela confirma antes) */
function consoleService(root: string, m: DeployConsoleManifest): Service {
  const found = findService(root, m)
  if (found) return found
  const created: Service = { id: randomUUID(), ...proposedService(root, m) }
  const next = saveSettings({ services: [...getSettings().services, created] })
  for (const wc of webContents.getAllWebContents()) if (!wc.isDestroyed()) wc.send('settings:changed', next)
  return created
}

export async function startConsole(root: string): Promise<void> {
  const m = consoleManifestOf(root)
  await services.startService(consoleService(root, m).id)
}

const serviceRunning = (root: string, m: DeployConsoleManifest) => {
  const s = findService(root, m)
  return !!s && services.serviceStates().find((st) => st.id === s.id)?.status === 'running'
}

// ---------- leitura ----------

export async function snapshot(root: string): Promise<DeploySnapshot> {
  const m = manifestOf(root)
  if (m.kind === 'script') return { ...script.snapshot(root), lockSupported: true }
  const origin = originOf(m)
  let boot: Bootstrap
  try {
    boot = await bootstrap(root, m)
  } catch {
    tokens.delete(root)
    const found = findService(root, m)
    const service = found
      ? { registered: true, name: found.name, command: found.command, cwd: found.cwd }
      : { registered: false, ...proposedService(root, m) }
    return { console: serviceRunning(root, m) ? 'starting' : 'stopped', origin, operation: null, releases: [], current: null, expectedTests: 0, service, lockSupported: true }
  }
  const releases = Array.isArray(boot.releases) ? boot.releases : []
  let current: DeployRelease | null = releases[0] ?? null
  if (current) {
    try {
      current = (await request<{ release: DeployRelease }>(origin, `/api/releases/${encodeURIComponent(current.tag)}`)).release
    } catch {
      /* fica o resumo do bootstrap */
    }
  }
  testStream.follow(root, origin, boot.active_operation ?? null, current)
  return { console: 'ready', origin, engineSession: boot.token ? createHash('sha256').update(boot.token).digest('hex') : undefined,
    operation: boot.active_operation ?? null, releases, current, expectedTests: Number(boot.expected_test_total) || 0, lockSupported: true }
}

/** Consulta os projetos recentes sem depender do repositório aberto na interface. */
export async function overview(): Promise<DeployOverviewEntry[]> {
  const settings = getSettings()
  const roots = new Set([...settings.recentProjects, ...settings.services.map((service) => service.cwd), ...script.activeRoots()])
  const projects = [...roots].flatMap((root) => {
    const { manifest } = readManifest(root)
    return manifest ? [{ root, manifest }] : []
  })
  return Promise.all(projects.map(async ({ root, manifest }) => ({
    root,
    manifest,
    snapshot: await snapshot(root).catch((e): DeploySnapshot => ({
      console: 'error', error: (e as Error).message, origin: '', operation: null, releases: [], current: null,
      expectedTests: 0, lockSupported: manifest.kind === 'console'
    }))
  })))
}

/** Trava compartilhada: o console consulta o S3, então demora um ou dois segundos */
async function engineLock(root: string, m: DeployManifest): Promise<DeployLock> {
  if (m.kind === 'script') return script.lock()
  const result = (await request<{ lock: DeployLock }>(originOf(m), '/api/lock', {}, 20_000)).lock
  return { ...result, local_host: os.hostname() }
}

export async function lock(root: string): Promise<DeployLock> {
  const manifest = manifestOf(root)
  const scope = await lockScope(root, manifest)
  const [engine, shared] = await Promise.all([engineLock(root, manifest), ovseer.sharedDeployLock(scope)])
  if (!shared) return { ...engine, engineStatus: engine.status, shared: null }
  return { ...engine, engineStatus: engine.status, shared, status: 'active', stale: shared.stale && (engine.status === 'free' || engine.stale),
    location: [engine.location, 'Ovseer'].filter(Boolean).join(' + '),
    lock: engine.status === 'active' ? engine.lock : { tag: shared.tag, host: shared.machine, user: shared.publisherName, acquired_at: shared.acquiredAt, status: 'reserved' } }
}

export async function log(root: string, tag: string, phase: string): Promise<string> {
  const m = manifestOf(root)
  if (m.kind === 'script') return script.log(root, tag, phase)
  const res = await fetch(`${originOf(m)}/api/releases/${encodeURIComponent(tag)}/logs/${encodeURIComponent(phase)}`, { signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`Falha HTTP ${res.status}`)
  return stripAnsi(await res.text())
}

// ---------- ações ----------

/** Gera o plano (preflight: git, AWS, trava); pode levar alguns minutos */
export const plan = async (root: string, typesenseFirst: boolean, target?: string) => {
  const m = manifestOf(root)
  const identity = await deploymentIdentity(root, m)
  const destination = ovseer.deploymentDestination()
  if (!destination) throw new Error('Conecte sua conta do Ovseer e selecione um workspace antes de fazer deploy.')
  const currentLock = await lock(root)
  if (currentLock.status === 'active') throw new Error(`Deploy bloqueado: ${currentLock.shared ? `${currentLock.shared.publisherName} em ${currentLock.shared.machine} reservou este projeto no Ovseer.` : 'há uma trava compartilhada no motor de deploy.'}`)
  const result = m.kind === 'script' ? await script.plan(root, m, target)
    : await post<DeployPlanResult>(root, '/api/plan', { typesense_first: typesenseFirst }, 10 * 60_000)
  plans.set(result.plan_id, { root, tag: result.plan.tag, ...identity, destination, expiresAt: Date.now() + 15 * 60000 })
  return result
}

export const run = async (root: string, planId: string, code?: string) => {
  const m = manifestOf(root)
  requireCode(code)
  const planned = plans.get(planId)
  plans.delete(planId)
  if (!planned || planned.root !== root || planned.expiresAt < Date.now()) throw new Error('Plano ausente ou expirado; gere um novo plano.')
  const identity = await deploymentIdentity(root, m)
  if (identity.projectKey !== planned.projectKey || identity.environment !== planned.environment || ovseer.deploymentDestination() !== planned.destination) {
    throw new Error('O repositório, ambiente ou conta mudou depois do plano. Gere um novo plano.')
  }
  return guardedStart(root, m, planned.tag, () => m.kind === 'script' ? script.run(root, m, planId)
    : post<{ operation: DeployOperation }>(root, '/api/deploy', { confirmed: true, plan_id: planId }).then((result) => result.operation), identity)
}

async function guardedStart(root: string, manifest: DeployManifest, tag: string, execute: () => Promise<DeployOperation>, identity?: { projectKey: string; environment: string }) {
  const guard = deploymentMutex()
  const reservation = await guard.reserve(root, identity ?? await deploymentIdentity(root, manifest), manifest.kind, tag)
  try {
    const engine = await engineLock(root, manifest)
    if (engine.status === 'active') throw new Error(`Deploy bloqueado pela trava do motor${engine.lock?.user ? `: ${engine.lock.user} em ${engine.lock.host ?? 'outro computador'}` : '.'}`)
  } catch (error) {
    try { await guard.abortBeforeDispatch(reservation) } catch { /* reserva permanece bloqueando até confirmar a liberação */ }
    throw error
  }
  return guard.dispatch(reservation, execute)
}

export const cancel = async (root: string, operationId: string, tag: string) => {
  const m = manifestOf(root)
  if (m.kind === 'script') return script.cancel(root, operationId)
  await post(root, '/api/operations/cancel', { confirmation: 'CANCELAR', operation_id: operationId, release_tag: tag })
}

export const resume = async (root: string, tag: string, code?: string) => {
  requireCode(code)
  const manifest = consoleManifestOf(root)
  return guardedStart(root, manifest, tag, () => post<{ operation: DeployOperation }>(root, `/api/releases/${encodeURIComponent(tag)}/resume`, {}).then((result) => result.operation))
}

export const releaseLock = async (root: string, code?: string) => {
  requireCodeAlways(code)
  const manifest = manifestOf(root)
  if ((await snapshot(root)).operation) throw new Error('Há uma operação ativa neste computador. Confirme o término antes de liberar a trava.')
  const current = await lock(root)
  if (current.status === 'free') return current
  if (current.status === 'active' && !current.stale) throw new Error('A trava ainda recebe sinais de execução. Confirme o término com o responsável.')
  if (current.shared && !current.shared.canRelease) throw new Error('Somente o responsável ou o dono do workspace pode liberar a reserva do Ovseer.')
  // Mantém a reserva do Ovseer enquanto a trava antiga do motor é liberada.
  if (manifest.kind === 'console' && current.engineStatus === 'active') await post(root, '/api/lock/release', { confirmation: 'LIBERAR' }, 30_000)
  if (current.shared) {
    await ovseer.forceReleaseDeployLock(await lockScope(root, manifest), current.shared.id)
    deploymentMutex().forgetReleased(root, current.shared.id)
  }
  return lock(root)
}

export function openConsole(root: string): Promise<void> {
  return shell.openExternal(originOf(consoleManifestOf(root)))
}
