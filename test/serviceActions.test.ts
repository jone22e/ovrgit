import { afterEach, describe, expect, it, vi } from 'vitest'
import { restartRunningServices } from '../src/renderer/src/serviceActions'
import type { Service, ServiceState } from '../src/shared/types'

const services: Service[] = ['Banco', 'Backend', 'Loja'].map((name) => ({ id: name, name, command: 'teste', cwd: '' }))

function setup() {
  const states: ServiceState[] = [
    { id: 'Banco', status: 'running' },
    { id: 'Backend', status: 'running' },
    { id: 'Loja', status: 'stopped' }
  ]
  const calls: string[] = []
  const api = {
    servicesStates: vi.fn(async () => states.map((s) => ({ ...s }))),
    serviceStop: vi.fn(async (id: string) => {
      calls.push(`stop:${id}`)
      states.find((s) => s.id === id)!.status = 'stopped'
    }),
    serviceStart: vi.fn(async (id: string) => {
      calls.push(`start:${id}`)
      states.find((s) => s.id === id)!.status = 'running'
    })
  }
  return { api, states, calls }
}

afterEach(() => vi.useRealTimers())

describe('reiniciar serviços ligados', () => {
  it('reinicia só os ligados ao clicar, na ordem cadastrada', async () => {
    const { api, calls, states } = setup()
    const stop = api.serviceStop.getMockImplementation()!
    api.serviceStop.mockImplementation(async (id) => {
      await stop(id)
      states[2].status = 'running'
    })
    expect(await restartRunningServices(api, services)).toEqual([])
    expect(calls).toEqual(['stop:Banco', 'start:Banco', 'stop:Backend', 'start:Backend'])
  })

  it('aguarda a saída real do processo antes de iniciar novamente', async () => {
    vi.useFakeTimers()
    const { api, states } = setup()
    api.serviceStop.mockImplementation(async (id) => {
      setTimeout(() => { states.find((s) => s.id === id)!.status = 'exited' }, 3000)
    })
    const result = restartRunningServices(api, services.slice(0, 1))
    await vi.advanceTimersByTimeAsync(2900)
    expect(api.serviceStart).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(100)
    expect(await result).toEqual([])
    expect(api.serviceStart).toHaveBeenCalledExactlyOnceWith('Banco')
  })

  it('não inicia uma segunda cópia se o processo não encerrar e continua com os demais', async () => {
    vi.useFakeTimers()
    const { api, states } = setup()
    api.serviceStop.mockImplementation(async (id) => {
      if (id !== 'Banco') states.find((s) => s.id === id)!.status = 'stopped'
    })
    const result = restartRunningServices(api, services)
    await vi.advanceTimersByTimeAsync(5000)
    expect(await result).toEqual(['Banco'])
    expect(api.serviceStart).toHaveBeenCalledExactlyOnceWith('Backend')
  })

  it('informa falhas de inicialização e continua com os demais', async () => {
    const { api } = setup()
    api.serviceStart.mockRejectedValueOnce(new Error('Falha ao iniciar'))
    expect(await restartRunningServices(api, services)).toEqual(['Banco'])
    expect(api.serviceStart).toHaveBeenLastCalledWith('Backend')
  })
})
