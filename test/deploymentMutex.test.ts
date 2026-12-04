import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeploymentMutex, type DeploymentMutexBackend } from '../src/main/deploymentMutex'
import type { DeploySnapshot } from '../src/shared/deploy'
import type { DeploymentLockClaim, SharedDeploymentLock } from '../src/shared/deploymentLocks'

const dirs: string[] = []
afterEach(() => { dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })); vi.useRealTimers(); vi.restoreAllMocks() })
function harness(kind: 'script' | 'console' = 'script') {
  const dir = mkdtempSync(path.join(tmpdir(), 'deploy-mutex-')); dirs.push(dir)
  let held: DeploymentLockClaim | null = null
  const snapshot: DeploySnapshot = { console: 'ready', origin: '', operation: null, releases: [], current: null, expectedTests: 0, lockSupported: false }
  const backend: DeploymentMutexBackend = {
    connection: () => ({ url: 'https://example.test', workspaceId: 'workspace' }),
    acquire: vi.fn(async (claim) => { if (held && held.id !== claim.id) throw new Error('ocupado'); held = claim; return {} as SharedDeploymentLock }),
    renew: vi.fn(async (claim) => { if (held?.id !== claim.id) throw new Error('reserva perdida') }),
    release: vi.fn(async (claim) => { if (held?.id === claim.id) held = null }),
    get: vi.fn(async () => held ? { ...held } as unknown as SharedDeploymentLock : null),
    inspect: vi.fn(async () => structuredClone(snapshot)),
    isEngineIdle: vi.fn(async () => true)
  }
  const file = path.join(dir, 'reservations.json')
  const mutex = new DeploymentMutex(file, backend)
  const scope = { projectKey: 'a'.repeat(64), environment: 'default' }
  const reserve = () => mutex.reserve('/project', scope, kind, 'v1')
  const operation = { operation_id: 'op', release_tag: 'v1', name: 'deploy', started_at: '', cancellable: true }
  return { mutex, backend, snapshot, file, reserve, operation, held: () => held }
}

describe('reserva combinada de deploys', () => {
  it('libera a operação encerrada antes de criar uma release quando o mesmo console confirma o motor livre', async () => {
    const h = harness('console')
    h.snapshot.engineSession = 'console-a'
    h.snapshot.current = { tag: 'previous', status: 'critical_passed', phases: {} }
    const reservation = await h.reserve()
    await h.mutex.dispatch(reservation, async () => h.operation)
    await h.mutex.tick()
    expect(h.backend.isEngineIdle).toHaveBeenCalledWith('/project')
    expect(h.held()).toBeNull()
  })
  it('recupera o término conhecido após reiniciar só o Ovseer, mantendo o mesmo console', async () => {
    const h = harness('console')
    h.snapshot.engineSession = 'console-a'
    const reservation = await h.reserve()
    await h.mutex.dispatch(reservation, async () => h.operation)
    await new DeploymentMutex(h.file, h.backend).tick()
    expect(h.held()).toBeNull()
  })
  it.each(['console-b', undefined])('mantém a reserva sem prova do mesmo processo do console: %s', async (session) => {
    const h = harness('console')
    h.snapshot.engineSession = 'console-a'
    const reservation = await h.reserve()
    await h.mutex.dispatch(reservation, async () => h.operation)
    h.snapshot.engineSession = session
    await h.mutex.tick()
    expect(h.backend.isEngineIdle).not.toHaveBeenCalled()
    expect(h.held()).not.toBeNull()
  })
  it('não libera com resposta de despacho perdida sem observar a operação', async () => {
    const h = harness('console')
    h.snapshot.engineSession = 'console-a'
    const reservation = await h.reserve()
    await expect(h.mutex.dispatch(reservation, async () => { throw new Error('resposta perdida') })).rejects.toThrow('resposta perdida')
    await h.mutex.tick()
    expect(h.backend.isEngineIdle).not.toHaveBeenCalled()
    expect(h.held()).not.toBeNull()
  })
  it('mantém a reserva com operação ativa, inclusive outra operação da mesma release', async () => {
    const h = harness('console')
    h.snapshot.engineSession = 'console-a'
    const reservation = await h.reserve()
    await h.mutex.dispatch(reservation, async () => h.operation)
    for (const operation_id of [h.operation.operation_id, 'manual-deploy']) {
      h.snapshot.operation = { ...h.operation, operation_id }
      await h.mutex.tick()
      expect(h.held()).not.toBeNull()
    }
    expect(h.backend.isEngineIdle).not.toHaveBeenCalled()
  })
  it('mantém a reserva se o motor continua ocupado ou a consulta falha', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const h = harness('console')
    h.snapshot.engineSession = 'console-a'
    const reservation = await h.reserve()
    await h.mutex.dispatch(reservation, async () => h.operation)
    vi.mocked(h.backend.isEngineIdle!).mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('offline'))
    await h.mutex.tick()
    expect(h.held()).not.toBeNull()
    await h.mutex.tick()
    expect(h.held()).not.toBeNull()
  })
  it('não libera se a confirmação do motor livre chega depois do encerramento do Ovseer', async () => {
    const h = harness('console')
    h.snapshot.engineSession = 'console-a'
    const reservation = await h.reserve()
    await h.mutex.dispatch(reservation, async () => h.operation)
    let resolve!: (idle: boolean) => void
    vi.mocked(h.backend.isEngineIdle!).mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    const pending = h.mutex.tick()
    await vi.waitFor(() => expect(resolve).toBeDefined())
    h.mutex.stop()
    resolve(true)
    await pending
    expect(h.held()).not.toBeNull()
  })
  it('reconfirma a reserva antes de executar e só libera após término conhecido', async () => {
    vi.useFakeTimers()
    const h = harness(), reservation = await h.reserve()
    await h.mutex.dispatch(reservation, async () => { h.snapshot.operation = h.operation; return h.operation })
    expect(h.backend.renew).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10000)
    await h.mutex.tick()
    expect(h.backend.renew).toHaveBeenCalledTimes(2)
    expect(h.held()).not.toBeNull()
    h.snapshot.operation = null
    h.snapshot.current = { tag: 'v1', status: 'completed', phases: {} }
    await h.mutex.tick()
    expect(h.held()).toBeNull()
  })
  it('não inicia se a reserva foi perdida ou o Ovseer não responde', async () => {
    const h = harness(), reservation = await h.reserve()
    vi.mocked(h.backend.renew).mockRejectedValueOnce(new Error('offline'))
    const execute = vi.fn(async () => h.operation)
    await expect(h.mutex.dispatch(reservation, execute)).rejects.toThrow('offline')
    expect(execute).not.toHaveBeenCalled()
    expect(h.held()).toBeNull()
  })
  it('a recusa do S3 antes do despacho libera apenas a reserva recém-adquirida', async () => {
    const h = harness(), reservation = await h.reserve()
    await h.mutex.abortBeforeDispatch(reservation)
    expect(h.held()).toBeNull()
    expect(h.backend.inspect).not.toHaveBeenCalled()
  })
  it('erro ambíguo e reinício não liberam a trava com base em histórico antigo', async () => {
    const h = harness()
    h.snapshot.current = { tag: 'v1', status: 'failed', phases: {} }
    const reservation = await h.reserve()
    await expect(h.mutex.dispatch(reservation, async () => { throw new Error('resposta perdida') })).rejects.toThrow('resposta perdida')
    await h.mutex.tick()
    expect(h.held()).not.toBeNull()
    const recovered = new DeploymentMutex(h.file, h.backend)
    await recovered.tick()
    expect(h.held()).not.toBeNull()
    h.snapshot.operation = h.operation
    await recovered.tick()
    h.snapshot.operation = null
    h.snapshot.current = { tag: 'v1', status: 'failed', updated_at: new Date().toISOString(), phases: {} }
    await recovered.tick()
    expect(h.held()).toBeNull()
  })
  it('não interpreta a falha anterior de uma retomada como término da operação nova', async () => {
    const h = harness()
    h.snapshot.current = { tag: 'v1', status: 'failed', phases: {} }
    const reservation = await h.reserve()
    await h.mutex.dispatch(reservation, async () => h.operation)
    await h.mutex.tick()
    expect(h.held()).not.toBeNull()
    h.snapshot.current.updated_at = new Date().toISOString()
    await h.mutex.tick()
    expect(h.held()).toBeNull()
  })
  it('guarda liberação pendente e não abre espaço para concorrente durante queda da rede', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const h = harness(), reservation = await h.reserve()
    await h.mutex.dispatch(reservation, async () => h.operation)
    h.snapshot.current = { tag: 'v1', status: 'completed', phases: {} }
    vi.mocked(h.backend.release).mockRejectedValueOnce(new Error('offline'))
    await h.mutex.tick()
    expect(h.held()).not.toBeNull()
    await expect(h.reserve()).rejects.toThrow('reserva pendente')
    await new DeploymentMutex(h.file, h.backend).tick()
    expect(h.held()).toBeNull()
  })
  it('reconcilia a reserva incerta liberada em outro computador antes de tentar uma nova', async () => {
    const h = harness(), reservation = await h.reserve()
    await expect(h.mutex.dispatch(reservation, async () => { throw new Error('ambíguo') })).rejects.toThrow('ambíguo')
    await h.backend.release(reservation.claim)
    const next = await h.reserve()
    expect(next.claim.id).not.toBe(reservation.claim.id)
  })
  it('não libera uma reserva se a consulta de término voltar depois do encerramento do app', async () => {
    const h = harness(), reservation = await h.reserve()
    await h.mutex.dispatch(reservation, async () => h.operation)
    let resolve!: (snapshot: DeploySnapshot) => void
    vi.mocked(h.backend.inspect).mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    const pending = h.mutex.tick()
    h.mutex.stop()
    resolve({ ...h.snapshot, current: { tag: 'v1', status: 'completed', phases: {} } })
    await pending
    expect(h.held()).not.toBeNull()
    await expect(h.reserve()).rejects.toThrow('encerrando')
  })
})
