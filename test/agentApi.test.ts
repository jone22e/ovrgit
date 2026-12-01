import { afterAll, describe, expect, it, vi } from 'vitest'
import http from 'node:http'
import type { Service, ServiceState } from '../src/shared/types'
import { resolveService, startAgentApi, stopAgentApi } from '../src/main/agentApi'

const services: Service[] = [
  { id: 'db', name: 'Banco de Dados', command: 'ssh -L 5432:db:5432 host', cwd: '' },
  { id: 'web', name: 'Servidor Web', command: 'npm run dev', cwd: '/p' }
]
const states = new Map<string, ServiceState>()
const log = new Map<string, string[]>()
const device = { id: 'ios:ID', name: 'iPhone', platform: 'ios' as const, runtime: 'iOS 26.5', running: true }
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64')
const simulators = {
  list: vi.fn(async () => ({ devices: [device], issues: {}, connected: [device.id] })),
  start: vi.fn(async () => device), stop: vi.fn(async () => undefined),
  screenshot: vi.fn(async () => png), action: vi.fn(async () => undefined),
  install: vi.fn(async () => ({ installed: true, appId: 'com.exemplo.app' })),
  launch: vi.fn(async (_id: string, appId: string) => ({ launched: true, appId })),
  openUrl: vi.fn(async () => ({ opened: true }))
}
const recordingState = { status: 'recording' as const, elapsedMs: 0, at: 0, label: 'Tela', by: 'agent' as const, exporting: null }
const recordingSession = { id: 'gravacao-20261201-143200', createdAt: '2026-12-01T17:32:00.000Z', label: 'Tela', durationMs: 60_000, widthPx: 1920, heightPx: 1080, sizeBytes: 1000, microphone: false, systemAudio: false, narration: [], clicks: 3 }
const recording = {
  state: vi.fn(() => ({ state: recordingState, lastExport: null })),
  sources: vi.fn(async () => ({ displays: [{ displayId: 1, name: 'Tela', isMain: true, widthPx: 1920, heightPx: 1080, detail: '1920 × 1080 · principal', thumbnail: null }], windows: [], microphones: [{ id: 'mic-usb', name: 'USB', isDefault: false }] })),
  list: vi.fn(async () => [recordingSession]),
  voices: vi.fn(async () => [{ language: 'pt', name: 'português', voice: 'Isadora', ready: true, missing: null, needsToken: true, modelUrl: 'https://huggingface.co/gradium/phonon-40m-pt', sizeMb: 75, license: 'CC BY-NC 4.0' }, { language: 'es', name: 'espanhol', voice: 'Regina', ready: false, missing: 'download', needsToken: true, modelUrl: 'https://huggingface.co/gradium/phonon-40m-es', sizeMb: 75, license: 'CC BY-NC 4.0' }]),
  start: vi.fn(async () => recordingState), pause: vi.fn(async () => recordingState), resume: vi.fn(async () => recordingState),
  stop: vi.fn(async () => recordingSession),
  narrate: vi.fn(async (text: string) => ({ file: 'narracao-001.wav', startMs: 1200, durationMs: 2500, text })),
  export: vi.fn(async (_id: string | undefined, _options: unknown, path: string | undefined) => ({ path: path ?? '/tmp/video.mp4', sizeBytes: 123 }))
}
const backend = {
  recording,
  skills: {
    list: vi.fn(async () => []), read: vi.fn(async () => ({ id: 'skill' } as any)),
    create: vi.fn(async (input: unknown) => ({ id: 'skill', ...input as object } as any)),
    update: vi.fn(async (id: string, input: unknown, version: number) => ({ id, ...input as object, version: version + 1 } as any)),
    enable: vi.fn(async () => {})
  },
  simulators,
  services: () => services,
  states: () => services.map((s) => states.get(s.id) ?? { id: s.id, status: 'stopped' as const }),
  async start(id: string) {
    states.set(id, { id, status: 'running', startedAt: Date.now(), ports: [] })
    log.set(id, ['conectando…'])
    // a porta abre um pouco depois, como num túnel de verdade
    setTimeout(() => {
      states.set(id, { id, status: 'running', startedAt: Date.now(), ports: [5432] })
      log.set(id, ['conectando…', 'Waiting for connections'])
    }, 300)
  },
  stop(id: string) {
    states.set(id, { id, status: 'exited', exitCode: 0 })
  },
  output: (id: string, n: number) => (log.get(id) ?? []).slice(-n),
  create(s: { name: string; command: string; cwd: string; autostart: boolean }) {
    const svc: Service = { id: `s${services.length + 1}`, name: s.name, command: s.command, cwd: s.cwd, autostart: s.autostart || undefined }
    services.push(svc)
    return svc
  }
}
const api = await startAgentApi(backend)
afterAll(stopAgentApi)
const call = (path: string, method = 'GET', token = api.token, body?: unknown) => fetch(`http://127.0.0.1:${api.port}${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })

describe('API local dos serviços para os agentes', () => {
  it('preserva acentos nas instruções mesmo quando o JSON chega em partes', async () => {
    const body = Buffer.from(JSON.stringify({ name: 'acao', description: 'Quando revisar', instructions: 'ação' }))
    const split = body.indexOf(Buffer.from('ç')) + 1
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(`http://127.0.0.1:${api.port}/skills`, { method: 'POST', headers: { Authorization: `Bearer ${api.token}`, 'Content-Type': 'application/json' } }, (res) => {
        res.resume(); res.on('end', () => resolve(res.statusCode!))
      })
      req.on('error', reject)
      req.write(body.subarray(0, split))
      setTimeout(() => req.end(body.subarray(split)), 10)
    })
    expect(status).toBe(201)
    expect(backend.skills.create).toHaveBeenLastCalledWith(expect.objectContaining({ instructions: 'ação' }))
  })
  it('protege e disponibiliza a biblioteca para o agente criar e ativar skills', async () => {
    expect((await call('/skills', 'GET', 'errado')).status).toBe(401)
    expect(await (await call('/skills')).json()).toEqual({ skills: [] })
    const input = { name: 'revisar-api', description: 'Quando revisar', instructions: 'Confira a API' }
    expect((await call('/skills', 'POST', api.token, input)).status).toBe(201)
    expect(backend.skills.create).toHaveBeenCalledWith(input)
    expect((await call('/skills/skill', 'PUT', api.token, { ...input, version: 2 })).status).toBe(200)
    expect(backend.skills.update).toHaveBeenCalledWith('skill', { ...input, version: 2 }, 2)
    expect((await call('/skills/skill/enable', 'POST', api.token, { enabled: 'sim' })).status).toBe(400)
    expect((await call('/skills/skill/enable', 'POST', api.token, { enabled: true })).status).toBe(200)
    expect(backend.skills.enable).toHaveBeenCalledWith('skill', true)
  })
  it('acha pelo id ou pelo nome, sem acento nem maiúsculas', () => {
    expect(resolveService(services, 'db')?.id).toBe('db')
    expect(resolveService(services, 'banco de dados')?.id).toBe('db')
    expect(resolveService(services, 'BANCO DE DADOS ')?.id).toBe('db')
    expect(resolveService(services, 'outro')).toBeUndefined()
  })
  it('exige o token', async () => {
    expect((await call('/services', 'GET', 'errado')).status).toBe(401)
  })
  it('lista, liga esperando a porta, lê a saída e desliga', async () => {
    const list = (await (await call('/services')).json()) as { services: { name: string; status: string }[] }
    expect(list.services.map((s) => `${s.name}:${s.status}`)).toEqual(['Banco de Dados:stopped', 'Servidor Web:stopped'])

    const started = (await (await call('/services/Banco%20de%20Dados/start?wait=5', 'POST')).json()) as { status: string; ports: number[]; ready: boolean; log: string[] }
    expect(started).toMatchObject({ status: 'running', ports: [5432], ready: true })
    expect(started.log).toContain('Waiting for connections')

    const out = (await (await call('/services/db/log?lines=1')).json()) as { log: string[] }
    expect(out.log).toEqual(['Waiting for connections'])

    const stopped = (await (await call('/services/db/stop', 'POST')).json()) as { status: string; exitCode: number }
    expect(stopped).toMatchObject({ status: 'exited', exitCode: 0 })
  })
  it('cadastra um serviço novo; nome repetido não duplica; sem nome ou comando, 400', async () => {
    const post = (body: unknown) => fetch(`http://127.0.0.1:${api.port}/services`, { method: 'POST', headers: { Authorization: `Bearer ${api.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const r = await post({ name: 'Túnel do Redis', command: 'ssh -L 6379:redis:6379 host', cwd: '/p', autostart: true })
    expect(r.status).toBe(201)
    expect((await r.json()) as object).toMatchObject({ name: 'Túnel do Redis', status: 'stopped', created: true })
    expect(services.find((s) => s.name === 'Túnel do Redis')).toMatchObject({ command: 'ssh -L 6379:redis:6379 host', cwd: '/p', autostart: true })
    const dup = await post({ name: 'tunel do redis', command: 'outro' })
    expect(dup.status).toBe(409)
    expect(services.filter((s) => /redis/i.test(s.name))).toHaveLength(1)
    expect((await post({ name: 'Sem comando' })).status).toBe(400)
  })
  it('serviço ou ação desconhecidos: 404 com a lista do que existe', async () => {
    const r = await call('/services/nada/start', 'POST')
    expect(r.status).toBe(404)
    expect(((await r.json()) as { error: string }).error).toContain('Banco de Dados')
    expect((await call('/services/db/reiniciar', 'POST')).status).toBe(404)
    expect((await call('/outra')).status).toBe(404)
  })
})

describe('API local dos simuladores para os agentes', () => {
  it('exige autenticação e identifica o aparelho explicitamente', async () => {
    expect((await call('/simulators', 'GET', 'errado')).status).toBe(401)
    const response = await call('/simulators')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ devices: [device], connected: ['ios:ID'] })
    expect((await call('/simulators/ios%3AID/start', 'POST')).status).toBe(200)
    expect(simulators.start).toHaveBeenCalledWith('ios:ID')
  })
  it('devolve a imagem original como PNG, sem serializar os bytes em JSON', async () => {
    const response = await call('/simulators/ios%3AID/screenshot')
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('x-image-width')).toBe('1')
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png)
  })
  it('aplica gestos válidos e bloqueia entradas inválidas antes de acionar o aparelho', async () => {
    const action = { type: 'tap', x: 0.5, y: 0.5 }
    expect((await call('/simulators/ios%3AID/action', 'POST', api.token, action)).status).toBe(200)
    expect(simulators.action).toHaveBeenCalledWith('ios:ID', action)
    const count = simulators.action.mock.calls.length
    for (const invalid of [null, {}, { type: 'tap', x: -1, y: 0 }, { type: 'text', text: 'ç' }]) expect((await call('/simulators/ios%3AID/action', 'POST', api.token, invalid)).status).toBe(400)
    expect(simulators.action.mock.calls).toHaveLength(count)
  })
  it('encaminha o artefato, o appId e a URL sem deduzir o projeto', async () => {
    expect((await call('/simulators/ios%3AID/install', 'POST', api.token, { path: '/p/build/Meu App.app' })).status).toBe(200)
    expect(simulators.install).toHaveBeenCalledWith('ios:ID', '/p/build/Meu App.app')
    expect((await call('/simulators/ios%3AID/launch', 'POST', api.token, { appId: 'com.exemplo.app' })).status).toBe(200)
    expect(simulators.launch).toHaveBeenCalledWith('ios:ID', 'com.exemplo.app')
    const url = 'exp://127.0.0.1:8081/?x=1&y=2'
    expect((await call('/simulators/ios%3AID/open-url', 'POST', api.token, { url })).status).toBe(200)
    expect(simulators.openUrl).toHaveBeenCalledWith('ios:ID', url)
    expect((await call('/simulators/ios%3AID/install', 'POST', api.token, {})).status).toBe(400)
    expect((await call('/simulators/ios%3AID/launch', 'POST', api.token, { appId: 'pkg; echo teste' })).status).toBe(400)
    expect((await call('/simulators/ios%3AID/start')).status).toBe(405)
  })
})

describe('API local de gravação de tela para os agentes', () => {
  it('exige o token e mostra o estado com as gravações recentes', async () => {
    expect((await call('/recording', 'GET', 'errado')).status).toBe(401)
    const body = await (await call('/recording')).json()
    expect(body.state.status).toBe('recording')
    expect(body.recordings).toEqual([recordingSession])
    // só o que o agente precisa: quais idiomas de narração já estão prontos
    expect(body.narration).toEqual([{ language: 'pt', name: 'português', ready: true }, { language: 'es', name: 'espanhol', ready: false }])
    expect((await (await call('/recording/sources')).json()).displays[0].displayId).toBe(1)
  })

  it('inicia na fonte pedida (ou na tela principal) e recusa uma fonte malformada', async () => {
    expect((await call('/recording/start', 'POST', api.token, { source: { kind: 'window', windowId: 330 } })).status).toBe(200)
    expect(recording.start).toHaveBeenLastCalledWith({ source: { kind: 'window', windowId: 330 }, microphone: false, microphoneId: null, systemAudio: false })
    expect((await call('/recording/start', 'POST', api.token, { systemAudio: true, microphoneId: 'mic-usb' })).status).toBe(200)
    expect(recording.start).toHaveBeenLastCalledWith({ source: undefined, microphone: true, microphoneId: 'mic-usb', systemAudio: true })
    // o idioma da narração segue para a gravação; um desconhecido é recusado antes de começar
    expect((await call('/recording/start', 'POST', api.token, { language: 'zh' })).status).toBe(200)
    expect(recording.start).toHaveBeenLastCalledWith({ source: undefined, microphone: false, microphoneId: null, systemAudio: false, language: 'zh' })
    const calls = recording.start.mock.calls.length
    expect((await call('/recording/start', 'POST', api.token, { language: 'fr' })).status).toBe(400)
    expect((await call('/recording/start', 'POST', api.token, { source: { kind: 'window' } })).status).toBe(400)
    expect(recording.start.mock.calls.length).toBe(calls)
  })

  it('narra, pausa, retoma, para e exporta', async () => {
    expect((await call('/recording/narrate', 'POST', api.token, { text: '  ' })).status).toBe(400)
    expect(await (await call('/recording/narrate', 'POST', api.token, { text: 'Clique em Novo pedido.' })).json()).toMatchObject({ startMs: 1200, durationMs: 2500 })
    expect((await call('/recording/pause', 'POST')).status).toBe(200)
    expect((await call('/recording/resume', 'POST')).status).toBe(200)
    expect((await (await call('/recording/stop', 'POST')).json()).id).toBe(recordingSession.id)
    const exported = await call('/recording/export', 'POST', api.token, { path: '/tmp/demo.mp4', speed: 1.5, compression: 3, zoom: false })
    expect(await exported.json()).toEqual({ path: '/tmp/demo.mp4', sizeBytes: 123 })
    expect(recording.export).toHaveBeenLastCalledWith(undefined, expect.objectContaining({ speed: 1.5, compression: 3, zoom: false }), '/tmp/demo.mp4')
  })

  it('quando falta a voz do idioma, a gravação não começa e o motivo volta para o agente', async () => {
    recording.start.mockRejectedValueOnce(new Error('A voz em espanhol ainda não está instalada neste computador.'))
    const response = await call('/recording/start', 'POST', api.token, { language: 'es' })
    expect(response.status).toBe(409)
    expect((await response.json()).error).toContain('espanhol')
  })

  it('devolve o motivo quando a operação não cabe no estado atual', async () => {
    recording.narrate.mockRejectedValueOnce(new Error('Não há gravação de tela em andamento: inicie a gravação antes de narrar.'))
    const response = await call('/recording/narrate', 'POST', api.token, { text: 'Olá' })
    expect(response.status).toBe(409)
    expect((await response.json()).error).toContain('inicie a gravação')
    expect((await call('/recording/stop', 'GET')).status).toBe(405)
    expect((await call('/recording/apagar', 'POST')).status).toBe(404)
  })
})
