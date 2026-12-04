import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeployTestStream } from '../src/main/deployTestStream'
import { applyDeployTestProgress, type DeployRelease, type DeploySnapshot, type DeployTestProgress } from '../src/shared/deploy'

const streams: DeployTestStream[] = []
afterEach(() => { streams.splice(0).forEach((stream) => stream.stopAll()); vi.unstubAllGlobals(); vi.useRealTimers() })
const operation = { operation_id: 'operation', release_tag: 'v1', name: 'deploy', started_at: '', cancellable: true }
const release = (): DeployRelease => ({ tag: 'v1', status: 'validating', event_sequence: 10, phases: { tests: { status: 'running', result: { total: 20, passed: 0, failed: 0 } } } })
const frame = (sequence: number, passed: number, failed = 0, tag = 'v1') => `id: ${sequence}\nevent: test_result\ndata: ${JSON.stringify({ sequence, type: 'test_result', release_tag: tag, tests: { total: 20, passed, failed } })}\n\n`
function harness() {
  const channels: ReadableStreamDefaultController<Uint8Array>[] = []
  const notify = vi.fn()
  const fetcher = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(new ReadableStream<Uint8Array>({ start(controller) { channels.push(controller) } })))
  vi.stubGlobal('fetch', fetcher)
  const stream = new DeployTestStream(notify); streams.push(stream)
  const send = (source: string, index = 0) => channels[index].enqueue(new TextEncoder().encode(source))
  return { stream, notify, fetcher, channels, send }
}

describe('resultados individuais pelo canal do console de deploy', () => {
  it('entrega cada resultado, inclusive quando vários chegam no mesmo bloco ou divididos pela rede', async () => {
    const h = harness()
    h.stream.follow('/repo', 'http://127.0.0.1:3098', operation, release())
    await vi.waitFor(() => expect(h.channels).toHaveLength(1))
    const source = frame(11, 1) + frame(12, 2) + frame(13, 2, 1)
    h.send(source.slice(0, 41)); h.send(source.slice(41))
    await vi.waitFor(() => expect(h.notify).toHaveBeenCalledTimes(3))
    expect(h.notify.mock.calls.map(([event]) => event.passed + event.failed)).toEqual([1, 2, 3])
    expect(h.notify).toHaveBeenLastCalledWith({ root: '/repo', tag: 'v1', operationId: 'operation', total: 20, passed: 2, failed: 1 })
    const url = new URL(String(h.fetcher.mock.calls[0][0]))
    expect(url.searchParams.get('after')).toBe('10')
    expect(url.searchParams.get('tag')).toBe('v1')
  })
  it('não repete histórico nem aceita resultados de outra release ou contagens inválidas', async () => {
    const h = harness(), current = release()
    current.phases.tests.result!.passed = 4
    h.stream.follow('/repo', 'http://127.0.0.1:3098', operation, current)
    await vi.waitFor(() => expect(h.channels).toHaveLength(1))
    h.send('data: null\n\ndata: inválido\n\n' + frame(9, 1) + frame(11, 3) + frame(12, 5, 0, 'other') + frame(13, 30) + frame(14, 5) + frame(14, 5))
    await vi.waitFor(() => expect(h.notify).toHaveBeenCalledTimes(1))
    expect(h.notify.mock.calls[0][0].passed).toBe(5)
  })
  it('reconecta a leitura a partir do último evento e não abre canais duplicados', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.stream.follow('/repo', 'http://127.0.0.1:3098', operation, release())
    await vi.advanceTimersByTimeAsync(0)
    h.stream.follow('/repo', 'http://127.0.0.1:3098', operation, release())
    h.send(frame(11, 1))
    await vi.advanceTimersByTimeAsync(0)
    h.channels[0].close()
    await vi.advanceTimersByTimeAsync(2000)
    expect(h.fetcher).toHaveBeenCalledTimes(2)
    expect(new URL(String(h.fetcher.mock.calls[1][0])).searchParams.get('after')).toBe('11')
    h.send(frame(11, 1) + frame(12, 2), 1)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.notify.mock.calls.map(([event]) => event.passed)).toEqual([1, 2])
  })
  it('encerra o canal ao concluir os testes ou trocar de operação e cancela reconexões ao sair', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.stream.follow('/repo', 'http://127.0.0.1:3098', operation, release())
    await vi.advanceTimersByTimeAsync(0)
    h.stream.follow('/repo', 'http://127.0.0.1:3098', { ...operation, operation_id: 'new-operation' }, release())
    await vi.advanceTimersByTimeAsync(0)
    h.send(frame(11, 1), 0)
    h.send(frame(11, 1), 1)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.notify).toHaveBeenCalledTimes(1)
    expect(h.notify.mock.calls[0][0].operationId).toBe('new-operation')
    const done = release(); done.phases.tests.status = 'completed'
    h.stream.follow('/repo', 'http://127.0.0.1:3098', operation, done)
    await vi.advanceTimersByTimeAsync(5000)
    expect(h.fetcher).toHaveBeenCalledTimes(2)
  })
})

describe('contagem ao vivo sobre o snapshot do menu', () => {
  const progress: DeployTestProgress = { root: '/repo', tag: 'v1', operationId: 'operation', total: 20, passed: 3, failed: 1 }
  const snapshot = (): DeploySnapshot => ({ console: 'ready', origin: '', operation, current: release(), releases: [], expectedTests: 20, lockSupported: true })
  it('atualiza a quantidade por evento e mantém outros detalhes dos testes', () => {
    const s = snapshot()
    s.current!.phases.tests.result!.groups = [{ file: 'stock.tap', total: 20, passed: 0, failed: 0 }]
    const next = applyDeployTestProgress(s, progress)
    expect(next.current?.phases.tests.result).toMatchObject({ total: 20, passed: 3, failed: 1, groups: [{ file: 'stock.tap' }] })
    expect(s.current?.phases.tests.result?.passed).toBe(0)
    expect(applyDeployTestProgress(next, { ...progress, passed: 2 }).current?.phases.tests.result?.passed).toBe(3)
  })
  it('não altera outra operação ou uma fase já encerrada', () => {
    const s = snapshot()
    expect(applyDeployTestProgress(s, { ...progress, operationId: 'old-operation' })).toBe(s)
    s.current!.phases.tests.status = 'completed'
    expect(applyDeployTestProgress(s, progress).current?.phases.tests.result?.passed).toBe(0)
  })
})
