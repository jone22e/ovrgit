import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BrowserController } from '../extensions/ovseer/controller.js'

/** Executa as funções injetadas em um DOM mínimo, sem abrir ou controlar um navegador. */
function setup() {
  const elements: any[] = []
  const createElement = () => {
    const values = new Map<string, string>(), listeners = new Map<string, (() => void)[]>()
    const element = {
      id: '', removed: false, children: [] as any[],
      style: {
        setProperty: (key: string, value: string) => values.set(key, value),
        getPropertyValue: (key: string) => values.get(key) ?? '',
        removeProperty: (key: string) => values.delete(key)
      },
      append(...children: any[]) { this.children.push(...children) },
      attachShadow: () => createElement(),
      setAttribute: () => {},
      addEventListener: (type: string, callback: () => void) => listeners.set(type, [...listeners.get(type) ?? [], callback]),
      dispatchEvent: (event: { type: string }) => listeners.get(event.type)?.forEach((callback) => callback()),
      remove() { this.removed = true }
    }
    elements.push(element)
    return element
  }
  const document = {
    createElement, createElementNS: (_ns: string, _tag: string) => createElement(),
    documentElement: createElement(), activeElement: null,
    getElementById: (id: string) => elements.find((e) => e.id === id && !e.removed)
  }
  const api = {
    runtime: { getURL: (file: string) => file },
    scripting: { executeScript: async ({ func, args = [] }: { func: Function; args?: unknown[] }) => {
      runInNewContext(`(${func.toString()})(...args)`, {
        document, args, setTimeout, clearTimeout, innerWidth: 1200, innerHeight: 800,
        CustomEvent: class { constructor(public type: string) {} }
      })
    } },
    debugger: { sendCommand: vi.fn(async () => ({})) }
  }
  const controller = new BrowserController(api, async () => ({}))
  const host = () => document.getElementById('__ovseer_control__')!
  return { controller, api, host }
}

afterEach(() => vi.useRealTimers())

describe('ponteiro visual da extensão', () => {
  it('oculta o ponteiro e limpa a etiqueta quando não há mais ações', async () => {
    vi.useFakeTimers()
    const { controller, host } = setup()
    await controller.overlay(10, 'Conversa', 'sessão')
    await controller.movePointer(10, { x: 30, y: 40 }, 'Clicando')
    expect(host().style.getPropertyValue('--ovseer-pointer-visibility')).toBe('visible')
    expect(host().style.getPropertyValue('--ovseer-pointer-action')).toBe('"Clicando"')
    await vi.advanceTimersByTimeAsync(1200)
    expect(host().style.getPropertyValue('--ovseer-pointer-visibility')).toBe('hidden')
    expect(host().style.getPropertyValue('--ovseer-pointer-action')).toBe('')
  })

  it('uma ação nova renova o prazo sem ser ocultada pelo temporizador anterior', async () => {
    vi.useFakeTimers()
    const { controller, host } = setup()
    await controller.overlay(10, 'Conversa', 'sessão')
    await controller.movePointer(10, { x: 30, y: 40 }, 'Clicando')
    await vi.advanceTimersByTimeAsync(800)
    await controller.indicate(10, 'Digitando', { x: 50, y: 60 })
    await vi.advanceTimersByTimeAsync(800)
    expect(host().style.getPropertyValue('--ovseer-pointer-visibility')).toBe('visible')
    expect(host().style.getPropertyValue('--ovseer-pointer-action')).toBe('"Digitando"')
    await vi.advanceTimersByTimeAsync(400)
    expect(host().style.getPropertyValue('--ovseer-pointer-visibility')).toBe('hidden')
    await controller.movePointer(10, { x: 70, y: 80 })
    expect(host().style.getPropertyValue('--ovseer-pointer-visibility')).toBe('visible')
  })

  it('não deixa a etiqueta presa se o clique falhar', async () => {
    vi.useFakeTimers()
    const { controller, api, host } = setup()
    await controller.overlay(10, 'Conversa', 'sessão')
    controller.point = async () => ({ x: 30, y: 40 })
    api.debugger.sendCommand.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('Falha no clique'))
    await expect(controller.click(10, 'referência')).rejects.toThrow('Falha no clique')
    await vi.advanceTimersByTimeAsync(1200)
    expect(host().style.getPropertyValue('--ovseer-pointer-visibility')).toBe('hidden')
    expect(host().style.getPropertyValue('--ovseer-pointer-action')).toBe('')
  })

  it('numa gravação de tela a seta fica à vista entre as ações e só a etiqueta some', async () => {
    vi.useFakeTimers()
    const { controller, host } = setup()
    controller.owners.set(10, 'sessão')
    await controller.overlay(10, 'Conversa', 'sessão')
    await controller.setRecording(true)
    await controller.movePointer(10, { x: 30, y: 40 }, 'Clicando')
    await vi.advanceTimersByTimeAsync(5000)
    expect(host().style.getPropertyValue('--ovseer-pointer-visibility')).toBe('visible')
    expect(host().style.getPropertyValue('--ovseer-activity-visibility')).toBe('hidden')
    // uma ação nova mostra a etiqueta de novo
    await controller.indicate(10, 'Digitando', { x: 50, y: 60 })
    expect(host().style.getPropertyValue('--ovseer-activity-visibility')).toBe('')
    // a página navegou no meio da gravação: a faixa é refeita e a seta continua onde estava
    await controller.overlay(10, 'Conversa', 'sessão')
    expect(host().style.getPropertyValue('--ovseer-pointer-visibility')).toBe('visible')
    expect(host().style.getPropertyValue('--ovseer-pointer-x')).toBe('50px')
    // a gravação terminou: a seta volta a sumir depois do prazo
    await controller.setRecording(false)
    await vi.advanceTimersByTimeAsync(1200)
    expect(host().style.getPropertyValue('--ovseer-pointer-visibility')).toBe('hidden')
  })

  it('marca o ponto do clique e, gravando, espera a seta chegar antes de clicar', async () => {
    vi.useFakeTimers()
    const { controller, api, host } = setup()
    controller.owners.set(10, 'sessão')
    await controller.overlay(10, 'Conversa', 'sessão')
    controller.point = async () => ({ x: 30, y: 40 })
    let pulses = 0
    host().addEventListener('__ovseer_click__', () => pulses++)
    await controller.click(10, 'referência')
    expect(pulses).toBe(1)
    expect(host().style.getPropertyValue('--ovseer-click-x')).toBe('30px')
    expect(host().style.getPropertyValue('--ovseer-click-y')).toBe('40px')
    // gravando: o clique só é enviado depois de a seta chegar ao ponto
    await controller.setRecording(true)
    api.debugger.sendCommand.mockClear()
    const clicking = controller.click(10, 'referência')
    await vi.advanceTimersByTimeAsync(300)
    expect(api.debugger.sendCommand).not.toHaveBeenCalledWith({ tabId: 10 }, 'Input.dispatchMouseEvent', expect.objectContaining({ type: 'mousePressed' }))
    await vi.advanceTimersByTimeAsync(100)
    await clicking
    expect(api.debugger.sendCommand).toHaveBeenCalledWith({ tabId: 10 }, 'Input.dispatchMouseEvent', expect.objectContaining({ type: 'mousePressed', x: 30, y: 40 }))
    expect(pulses).toBe(2)
  })

  it('ao começar a gravar, a seta já aparece no centro da página antes de qualquer ação', async () => {
    vi.useFakeTimers()
    const { controller, host } = setup()
    controller.owners.set(10, 'sessão')
    await controller.overlay(10, 'Conversa', 'sessão')
    expect(host().style.getPropertyValue('--ovseer-pointer-visibility')).toBe('')
    await controller.setRecording(true)
    expect(host().style.getPropertyValue('--ovseer-pointer-visibility')).toBe('visible')
    expect(host().style.getPropertyValue('--ovseer-pointer-x')).toBe('600px')
    expect(host().style.getPropertyValue('--ovseer-activity-visibility')).toBe('hidden')
    // a página navegou antes de qualquer ação: a seta volta no centro, sem etiqueta
    await controller.overlay(10, 'Conversa', 'sessão')
    expect(host().style.getPropertyValue('--ovseer-pointer-visibility')).toBe('visible')
    // uma ação depois move a seta normalmente
    await controller.movePointer(10, { x: 30, y: 40 }, 'Clicando')
    expect(host().style.getPropertyValue('--ovseer-pointer-x')).toBe('30px')
  })
})
