import { afterEach, expect, it, vi } from 'vitest'
import { ChromeBridge } from '../src/main/chromeBridge'

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('conecta automaticamente, acompanha mudanças de porta e respeita pausa e autorização das abas', async () => {
  const bridge = new ChromeBridge()
  const { connection } = await bridge.ready
  let currentConnection = connection
  const local: Record<string, unknown> = { connection: 'configuração manual antiga' }, sessionStorage: Record<string, unknown> = {}
  const originalFetch = globalThis.fetch
  vi.stubGlobal('fetch', vi.fn((input: string | URL | Request, init?: RequestInit) => {
    if (String(input).endsWith('/connection.json')) return Promise.resolve(new Response(JSON.stringify({ connection: currentConnection })))
    return originalFetch(input, init)
  }))
  const storage = (data: Record<string, unknown>) => ({
    get: vi.fn(async (key: string) => ({ [key]: data[key] })),
    set: vi.fn(async (values: object) => { Object.assign(data, values) }),
    remove: vi.fn(async (key: string) => { delete data[key] })
  })
  const listener = () => ({ addListener: vi.fn() })
  const chrome = {
    runtime: { id: 'a'.repeat(32), getManifest: () => ({ version: '1.0.7' }), getURL: (file: string) => `chrome-extension://${'a'.repeat(32)}/${file}`, onMessage: listener(), onStartup: listener(), onInstalled: listener() },
    storage: { local: storage(local), session: storage(sessionStorage) },
    action: { setBadgeText: vi.fn(async () => {}), setBadgeBackgroundColor: vi.fn(async () => {}) },
    tabs: { query: vi.fn(async () => [{ id: 9, url: 'https://exemplo.test', title: 'Exemplo' }]), create: vi.fn(async () => ({ id: 9 })), remove: vi.fn(async () => {}), get: vi.fn(async () => ({ id: 9, url: 'https://exemplo.test', title: 'Exemplo' })), onRemoved: listener(), onUpdated: listener() },
    scripting: { executeScript: vi.fn(async () => {}) },
    debugger: { attach: vi.fn(async () => {}), detach: vi.fn(async () => {}), onEvent: listener(), onDetach: listener(), sendCommand: vi.fn(async (_target: object, method: string) => method === 'Page.captureScreenshot' ? { data: 'imagem-verificada' } : {}) },
    alarms: { create: vi.fn(async () => {}), onAlarm: listener() }
  }
  vi.stubGlobal('chrome', chrome)
  await import('../extensions/ovseer/background.js')
  const receive = chrome.runtime.onMessage.addListener.mock.calls[0][0] as (message: object, sender: object, respond: (result: any) => void) => void
  const message = (data: object, tab?: object): Promise<any> => new Promise((resolve) => receive(data, { id: chrome.runtime.id, url: tab ? 'https://exemplo.test' : chrome.runtime.getURL('popup.html'), ...(tab ? { tab } : {}) }, resolve))
  let nextBridge: ChromeBridge | undefined
  try {
    const tabPopup = await new Promise<any>((resolve) => receive({ type: 'state' }, { id: chrome.runtime.id, url: chrome.runtime.getURL('popup.html'), tab: { id: 55 } }, resolve))
    expect(tabPopup.error).toBeFalsy()
    expect(await message({ type: 'connect' }, { id: 9 })).toMatchObject({ error: 'Ação inválida.' })
    await vi.waitFor(async () => expect((await message({ type: 'state' })).connected).toBe(true))
    expect(local.connection).toBeUndefined()
    expect(JSON.stringify(await message({ type: 'state' }))).not.toContain(connection)
    const idle = bridge.session('Codex · Conversa de ontem sem abas')
    await idle.call('browser_tabs', { action: 'list' })
    expect((await message({ type: 'state' })).sessions).toEqual([])
    const session = bridge.session('Codex · Extensão')
    expect(await session.call('browser_tabs', { action: 'new', url: 'https://exemplo.test' })).toMatchObject({ tabId: 9 })
    let info: { id: string }
    await vi.waitFor(async () => { const state = await message({ type: 'state' }); expect(state.sessions).toHaveLength(1); info = state.sessions[0] })
    expect(await session.call('browser_take_screenshot', {})).toBe('imagem-verificada')
    expect(chrome.debugger.attach).toHaveBeenCalledWith({ tabId: 9 }, '1.3')
    expect(await message({ type: 'stop', session: info!.id }, { id: 9 })).toEqual({ ok: true })
    await expect(session.call('browser_take_screenshot', {})).rejects.toThrow('Retomar')
    expect(chrome.debugger.detach).toHaveBeenCalledWith({ tabId: 9 })
    expect((await message({ type: 'state' })).sessions).toMatchObject([{ id: info!.id, state: 'stopped', tabs: [] }])
    expect(await message({ type: 'resume', session: info!.id })).toEqual({ ok: true })
    expect((await message({ type: 'state' })).sessions).toEqual([])
    expect(await session.call('browser_tabs', { action: 'new', url: 'https://exemplo.test' })).toMatchObject({ tabId: 9 })
    expect((await message({ type: 'state' })).sessions).toMatchObject([{ id: info!.id, tabs: [9] }])
    await session.call('browser_close', {})
    expect((await message({ type: 'state' })).sessions).toEqual([])
    expect(await session.call('browser_tabs', { action: 'new', url: 'https://exemplo.test' })).toMatchObject({ tabId: 9 })
    await message({ type: 'disconnect' })
    expect(await message({ type: 'state' })).toMatchObject({ connected: false, paused: true })
    await message({ type: 'connect' })
    await vi.waitFor(async () => expect((await message({ type: 'state' })).connected).toBe(true))
    nextBridge = new ChromeBridge()
    currentConnection = (await nextBridge.ready).connection
    await bridge.close()
    await vi.waitFor(async () => {
      await message({ type: 'state' })
      expect(nextBridge!.connected).toBe(true)
    })
    expect(await nextBridge.session('Nova conversa').call('browser_tabs', { action: 'new', url: 'https://exemplo.test' })).toMatchObject({ tabId: 9 })
  } finally {
    await message({ type: 'disconnect' })
    await bridge.close()
    await nextBridge?.close()
  }
})

it('retoma sozinho quando o app fica disponível depois da extensão, sem abrir o popup nem clicar', async () => {
  vi.resetModules()
  vi.useFakeTimers()
  let ready = false, reads = 0, polls = 0
  const local: Record<string, unknown> = {}
  const listener = () => ({ addListener: vi.fn() })
  const chrome = {
    runtime: { id: 'a'.repeat(32), getManifest: () => ({ version: '1.0.7' }), getURL: (f: string) => `chrome-extension://${'a'.repeat(32)}/${f}`, onMessage: listener(), onStartup: listener(), onInstalled: listener() },
    storage: {
      local: { get: async (k: string) => ({ [k]: local[k] }), set: async (v: object) => { Object.assign(local, v) }, remove: async (k: string) => { delete local[k] } },
      session: { get: async () => ({}), set: async () => {}, remove: async () => {} }
    },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    tabs: { query: async () => [], onRemoved: listener(), onUpdated: listener() },
    debugger: { onEvent: listener(), onDetach: listener() },
    alarms: { create: async () => {}, onAlarm: listener() }
  }
  vi.stubGlobal('chrome', chrome)
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    if (input.endsWith('/connection.json')) {
      reads++
      return ready ? new Response(JSON.stringify({ connection: `http://127.0.0.1:12345/extension/${'a'.repeat(32)}` })) : new Response('{}', { status: 404 })
    }
    polls++
    if (JSON.parse(String(init?.body)).immediate) return new Response(JSON.stringify({ sessions: [], commands: [] }))
    return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('Interrompido.')), { once: true }))
  }))
  await import('../extensions/ovseer/background.js')
  const receive = chrome.runtime.onMessage.addListener.mock.calls[0][0] as (m: object, s: object, cb: (r: any) => void) => void
  const message = (m: object) => new Promise<any>((resolve) => receive(m, { id: chrome.runtime.id, url: chrome.runtime.getURL('popup.html') }, resolve))
  try {
    await vi.waitFor(() => expect(reads).toBe(1))
    expect(polls).toBe(0)
    ready = true
    await vi.advanceTimersByTimeAsync(1100)
    expect(reads).toBe(2)
    expect(polls).toBeGreaterThan(0)
    expect(await message({ type: 'state' })).toMatchObject({ connected: true, paused: false })
    await message({ type: 'disconnect' })
    const before = reads
    await vi.advanceTimersByTimeAsync(30_000)
    expect(reads).toBe(before)
    expect(await message({ type: 'state' })).toMatchObject({ connected: false, paused: true })
  } finally { await message({ type: 'disconnect' }) }
})


it('recarrega sozinha quando o app traz uma versão mais nova, uma vez por versão e nunca no meio de um comando', async () => {
  const local: Record<string, unknown> = {}
  let appVersion: string | undefined = '1.0.8'
  let polls = 0, command = false
  const boot = async () => {
    vi.resetModules()
    const listener = () => ({ addListener: vi.fn() })
    const chrome = {
      runtime: { id: 'a'.repeat(32), reload: vi.fn(), getManifest: () => ({ version: '1.0.7' }), getURL: (f: string) => `chrome-extension://${'a'.repeat(32)}/${f}`, onMessage: listener(), onStartup: listener(), onInstalled: listener() },
      storage: {
        local: { get: async (k: string) => ({ [k]: local[k] }), set: async (v: object) => { Object.assign(local, v) }, remove: async (k: string) => { delete local[k] } },
        session: { get: async () => ({}), set: async () => {}, remove: async () => {} }
      },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
      tabs: { query: async () => [], onRemoved: listener(), onUpdated: listener() },
      debugger: { onEvent: listener(), onDetach: listener() },
      alarms: { create: async () => {}, onAlarm: listener() }
    }
    vi.stubGlobal('chrome', chrome)
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith('/connection.json')) return new Response(JSON.stringify({ connection: `http://127.0.0.1:12345/extension/${'a'.repeat(32)}` }))
      if (input.endsWith('/result')) return new Response('{}')
      polls++
      const commands = command ? [{ id: 'c1', session: 's1', epoch: 'e', name: 'browser_tabs', args: { action: 'list' }, deadline: Date.now() + 30_000 }] : []
      if (JSON.parse(String(init?.body)).immediate) return new Response(JSON.stringify({ sessions: [], commands, ...(appVersion ? { version: appVersion } : {}) }))
      return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('Interrompido.')), { once: true }))
    }))
    const before = polls
    await import('../extensions/ovseer/background.js')
    // a primeira resposta já foi tratada quando o segundo ciclo começa (ou quando a extensão pediu para recarregar)
    await vi.waitFor(() => expect(polls > before + 1 || chrome.runtime.reload.mock.calls.length > 0).toBe(true))
    return chrome
  }
  // versão mais nova em disco: recarrega e anota para não repetir
  expect((await boot()).runtime.reload).toHaveBeenCalledTimes(1)
  expect(local.reloadedFor).toBe('1.0.8')
  // voltou ainda na 1.0.7 (o Chrome a carregou de outra pasta): não fica recarregando sem parar
  expect((await boot()).runtime.reload).not.toHaveBeenCalled()
  // um comando do agente chegou no mesmo ciclo: a extensão não se recarrega no meio dele
  delete local.reloadedFor
  command = true
  expect((await boot()).runtime.reload).not.toHaveBeenCalled()
  expect(local.reloadedFor).toBeUndefined()
  command = false
  // app da mesma versão, mais antigo, ou anterior a este recurso: nada a fazer
  for (const version of ['1.0.7', '1.0.6', undefined]) {
    appVersion = version
    delete local.reloadedFor
    expect((await boot()).runtime.reload).not.toHaveBeenCalled()
  }
})
