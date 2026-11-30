import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeploymentStream, type DeploymentConnection } from '../src/main/deploymentStream'
import type { DeploymentRecord } from '../src/shared/deployments'

class Socket {
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  send = vi.fn()
  close() { this.readyState = 3; this.onclose?.() }
  open() { this.readyState = 1; this.onopen?.() }
  message(type: string) { this.onmessage?.({ data: JSON.stringify({ type }) }) }
}
const connection = (key = 'a'): DeploymentConnection => ({ key, url: 'https://ovseer.example', token: `secret-${key}`, workspaceId: `workspace-${key}` })
const record = { id: 'deploy', publisherName: 'Outra pessoa', machine: 'Outro computador' } as DeploymentRecord
const streams: DeploymentStream[] = []
afterEach(() => { streams.splice(0).forEach((stream) => stream.stop()); vi.useRealTimers() })
function harness(load = vi.fn(async () => ({ deployments: [record], serverTime: new Date().toISOString() }))) {
  const sockets: Socket[] = []
  const urls: string[] = []
  const notify = vi.fn()
  const stream = new DeploymentStream(load, notify, (url) => {
    urls.push(url); const socket = new Socket(); sockets.push(socket); return socket as unknown as WebSocket
  })
  streams.push(stream)
  return { stream, sockets, urls, notify, load }
}

describe('WebSocket de deploys do workspace', () => {
  it('autentica sem token na URL, busca após ready/changed e recupera o estado após reconexão', async () => {
    vi.useFakeTimers()
    const { stream, sockets, urls, load, notify } = harness()
    stream.configure(connection())
    expect(load).not.toHaveBeenCalled()
    sockets[0].open()
    expect(urls[0]).toBe('wss://ovseer.example/api/deployments/ws')
    expect(sockets[0].send).toHaveBeenCalledWith(JSON.stringify({ type: 'auth', token: 'secret-a', workspaceId: 'workspace-a' }))
    sockets[0].message('ready')
    await vi.advanceTimersByTimeAsync(0)
    expect(stream.snapshot()).toMatchObject({ live: true, records: [record] })
    sockets[0].message('changed')
    await vi.advanceTimersByTimeAsync(0)
    expect(load).toHaveBeenCalledTimes(2)
    sockets[0].close()
    expect(stream.snapshot()).toMatchObject({ live: false, records: [record] })
    await vi.advanceTimersByTimeAsync(2000)
    sockets[1].open(); sockets[1].message('ready')
    await vi.advanceTimersByTimeAsync(0)
    expect(load).toHaveBeenCalledTimes(3)
    expect(stream.snapshot().live).toBe(true)
    expect(JSON.stringify(notify.mock.calls)).not.toContain('secret-a')
  })
  it('não aceita resposta atrasada da conta anterior nem dados após desconexão', async () => {
    vi.useFakeTimers()
    let resolve!: (value: { deployments: DeploymentRecord[]; serverTime: string }) => void
    const load = vi.fn(() => new Promise<{ deployments: DeploymentRecord[]; serverTime: string }>((done) => { resolve = done }))
    const { stream, sockets } = harness(load)
    stream.configure(connection('a')); sockets[0].open(); sockets[0].message('ready')
    const old = resolve
    stream.configure(connection('b'))
    expect(stream.snapshot().records).toEqual([])
    sockets[1].open(); sockets[1].message('ready')
    old({ deployments: [record], serverTime: new Date().toISOString() })
    await vi.advanceTimersByTimeAsync(0)
    expect(load).toHaveBeenLastCalledWith('workspace-b')
    expect(stream.snapshot().records).toEqual([])
    sockets[1].close()
    resolve({ deployments: [record], serverTime: new Date().toISOString() })
    await vi.advanceTimersByTimeAsync(0)
    expect(stream.snapshot().live).toBe(false)
    expect(stream.snapshot().records).toEqual([])
    stream.configure(null)
    expect(stream.snapshot()).toMatchObject({ configured: false, records: [] })
  })
  it('agrupa mudanças durante a consulta e não perde a atualização final', async () => {
    vi.useFakeTimers()
    let resolve!: (value: { deployments: DeploymentRecord[]; serverTime: string }) => void
    const load = vi.fn(() => new Promise<{ deployments: DeploymentRecord[]; serverTime: string }>((done) => { resolve = done }))
    const { stream, sockets } = harness(load)
    stream.configure(connection()); sockets[0].open(); sockets[0].message('ready')
    sockets[0].message('changed'); sockets[0].message('changed')
    resolve({ deployments: [record], serverTime: new Date().toISOString() })
    await vi.advanceTimersByTimeAsync(0)
    expect(stream.snapshot().records).toEqual([])
    expect(load).toHaveBeenCalledTimes(2)
    resolve({ deployments: [{ ...record, active: false }], serverTime: new Date().toISOString() })
    await vi.advanceTimersByTimeAsync(0)
    expect(stream.snapshot().records[0].active).toBe(false)
    expect(stream.snapshot().live).toBe(true)
  })
  it('fecha sockets sem autenticação e cancela a reconexão ao parar', async () => {
    vi.useFakeTimers()
    const { stream, sockets } = harness()
    stream.configure(connection()); sockets[0].open()
    await vi.advanceTimersByTimeAsync(10000)
    expect(sockets[0].readyState).toBe(3)
    stream.stop()
    await vi.advanceTimersByTimeAsync(20000)
    expect(sockets).toHaveLength(1)
  })
})
