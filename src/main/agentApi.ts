import http from 'node:http'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import type { AgentWindowInfo, Service, ServiceState } from '../shared/types'
import type { LibrarySkill, SharedSkill } from '../shared/skills'
import { ScheduleError, type Scheduler } from './schedules'
import { scheduleInstructions } from './scheduleInstructions'
import { MissionProgressValidationError, type AgentMissionProgress } from '../shared/agentMissionProgress'
import { validSimulatorAction, type SimulatorAction, type SimulatorCatalog, type SimulatorDevice } from '../shared/simulator'
import { isNarrationLanguage, NARRATION_LANGUAGES, validRecordingSource, type NarrationVoice, type RecordingNarration, type RecordingSession, type RecordingSources, type RecordingStartOptions, type RecordingState } from '../shared/recording'

/**
 * API local para os agentes mexerem nos serviços do Ovseer sem passar pela tela: listar, ligar (esperando a porta
 * abrir), desligar, ler a saída e cadastrar um serviço novo. Só responde em 127.0.0.1 e exige um token sorteado a
 * cada abertura do app, que vai para o agente na nota de serviços (agentChat.servicesNote). Editar e remover
 * continuam só na tela: um serviço sobrevive à conversa, e essa decisão é do usuário.
 */

export interface AgentApiBackend {
  missionProgress?: {
    agent(uid: string): Pick<AgentWindowInfo, 'provider' | 'sessionId'> | null
    get(provider: AgentWindowInfo['provider'], sessionId: string): AgentMissionProgress | null
    set(provider: AgentWindowInfo['provider'], sessionId: string, input: unknown, replace: boolean): AgentMissionProgress
    remove(provider: AgentWindowInfo['provider'], sessionId: string): void
  }
  skills?: {
    list(): Promise<LibrarySkill[]>
    read(id: string): Promise<SharedSkill>
    create(input: unknown): Promise<SharedSkill>
    update(id: string, input: unknown, version: number): Promise<SharedSkill>
    enable(id: string, enabled: boolean): Promise<void>
  }
  schedules?: Pick<Scheduler, 'list' | 'create' | 'update' | 'enable' | 'remove' | 'run'>
  scheduleAgent?: (uid: string) => AgentWindowInfo | null
  services(): Service[]
  states(): ServiceState[]
  start(id: string): Promise<void>
  stop(id: string): void
  /** Últimas linhas da saída (sem códigos de cor) */
  output(id: string, lines: number): string[]
  /** Cadastra um serviço novo (entra na lista do menu Serviços) */
  create(s: { name: string; command: string; cwd: string; autostart: boolean }): Service | Promise<Service>
  simulators?: {
    list(): Promise<SimulatorCatalog & { connected: string[] }>
    start(id: string): Promise<SimulatorDevice>
    stop(id: string): Promise<void>
    screenshot(id: string): Promise<Buffer>
    action(id: string, action: SimulatorAction): Promise<void>
    install(id: string, path: string): Promise<{ installed: boolean; appId?: string }>
    launch(id: string, appId: string): Promise<{ launched: boolean; appId: string }>
    openUrl(id: string, url: string): Promise<{ opened: boolean }>
  }
  /** Gravação de tela conduzida pelo agente: iniciar, narrar, parar e exportar */
  recording?: {
    state(): { state: RecordingState; lastExport: { id: string; path?: string; sizeBytes?: number; error?: string } | null }
    sources(): Promise<RecordingSources>
    /** A voz de cada idioma de narração: pronta ou o que falta */
    voices(): Promise<NarrationVoice[]>
    list(): Promise<RecordingSession[]>
    start(options: RecordingStartOptions): Promise<RecordingState>
    pause(): Promise<RecordingState>
    resume(): Promise<RecordingState>
    stop(): Promise<RecordingSession>
    narrate(text: string): Promise<RecordingNarration>
    /** Sem `id`, a gravação mais recente; sem `path`, a pasta de gravações */
    export(id: string | undefined, options: unknown, path: string | undefined): Promise<{ path: string; sizeBytes: number }>
  }
}

/** Corpo JSON de um pedido (limitado a 64 KB) */
function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let bytes = 0
    req.on('data', (c: Buffer) => {
      bytes += c.length
      if (bytes > 65_536) {
        reject(new Error('Corpo grande demais.'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export interface AgentApiInfo {
  port: number
  token: string
}

let info: AgentApiInfo | null = null
let server: http.Server | null = null
/** Porta e token da API, para a nota que vai ao agente (null: API desligada) */
export const agentApiInfo = () => info

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
/** Acha o serviço pelo id ou pelo nome (sem diferenciar acento nem maiúsculas) */
export function resolveService(list: Service[], key: string): Service | undefined {
  const k = fold(key)
  return list.find((s) => s.id === key) ?? list.find((s) => fold(s.name) === k)
}

/** Estado de um serviço como a API devolve */
export function serviceView(s: Service, st: ServiceState | undefined) {
  return { id: s.id, name: s.name, cwd: s.cwd || null, status: st?.status ?? 'stopped', ports: st?.ports ?? [], startedAt: st?.startedAt ?? null, exitCode: st?.exitCode ?? null, lastLine: st?.lastLine ?? null }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function startAgentApi(backend: AgentApiBackend): Promise<AgentApiInfo> {
  stopAgentApi()
  const token = randomBytes(24).toString('base64url')
  const json = (res: http.ServerResponse, code: number, body: unknown) => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(body))
  }
  const srv = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const auth = req.headers.authorization ?? ''
      if (auth !== `Bearer ${token}`) return json(res, 401, { error: 'Token inválido. Use o cabeçalho Authorization: Bearer <token> da nota de serviços.' })
      const parts = url.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p))
      if (parts[0] === 'agents') {
        if (parts.length !== 3 || parts[2] !== 'progress') return json(res, 404, { error: 'Use /agents/{uid}/progress.' })
        const progress = backend.missionProgress
        if (!progress) return json(res, 503, { error: 'Progresso de missões indisponível.' })
        if (!['GET', 'PUT', 'PATCH', 'DELETE'].includes(req.method ?? '')) return json(res, 405, { error: 'Use GET, PUT, PATCH ou DELETE.' })
        let data: Record<string, unknown> = {}
        if (req.method !== 'GET') {
          try {
            data = JSON.parse(await readBody(req))
            if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error()
          } catch { return json(res, 400, { error: 'Envie um objeto JSON válido.' }) }
        }
        // Resolve depois de ler o corpo: uma troca de conversa não pode atualizar a missão anterior.
        const agent = progress.agent(parts[1])
        if (!agent) return json(res, 404, { error: 'Conversa não encontrada.' })
        if (!agent.sessionId) return json(res, 409, { error: 'Aguarde a conversa receber uma sessão e consulte novamente.' })
        const { provider, sessionId } = agent
        if (req.method === 'GET') return json(res, 200, { sessionId, progress: progress.get(provider, sessionId) })
        if (data.sessionId !== sessionId) return json(res, 409, { error: 'sessionId diferente da conversa atual. Consulte GET antes de atualizar.' })
        const { sessionId: _sessionId, ...input } = data
        try {
          if (req.method === 'DELETE') {
            if (Object.keys(input).length) return json(res, 400, { error: 'DELETE aceita apenas sessionId.' })
            progress.remove(provider, sessionId)
            return json(res, 200, { sessionId, progress: null })
          }
          const existed = progress.get(provider, sessionId)
          const value = progress.set(provider, sessionId, input, req.method === 'PUT')
          return json(res, existed ? 200 : 201, { sessionId, progress: value })
        } catch (error) {
          if (error instanceof MissionProgressValidationError) return json(res, 400, { error: error.message })
          throw error
        }
      }
      if (parts[0] === 'skills') {
        const skills = backend.skills
        if (!skills) return json(res, 503, { error: 'Biblioteca de skills indisponível.' })
        const id = parts[1], action = parts[2]
        if (parts.length > 3) return json(res, 404, { error: 'Rota de skill desconhecida.' })
        if (req.method === 'GET' && !action) return json(res, 200, id ? await skills.read(id) : { skills: await skills.list() })
        if ((req.method === 'POST' && !id) || (req.method === 'PUT' && id && !action) || (req.method === 'POST' && id && action === 'enable')) {
          let data: Record<string, unknown>
          try {
            data = JSON.parse(await readBody(req))
            if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error()
          } catch { return json(res, 400, { error: 'Envie um objeto JSON válido.' }) }
          try {
            if (action === 'enable') {
              if (typeof data.enabled !== 'boolean') return json(res, 400, { error: 'Informe enabled como booleano.' })
              await skills.enable(id, data.enabled)
              return json(res, 200, { enabled: data.enabled })
            }
            return json(res, id ? 200 : 201, id ? await skills.update(id, data, data.version as number) : await skills.create(data))
          } catch (e) { return json(res, 400, { error: String((e as Error).message ?? e) }) }
        }
        return json(res, 405, { error: 'Use GET/POST /skills, GET/PUT /skills/{id}, POST /skills/{id}/enable.' })
      }
      if (parts[0] === 'schedules') {
        const schedules = backend.schedules
        if (!schedules) return json(res, 503, { error: 'Agendamentos indisponíveis nesta instância.' })
        if (parts.length > 3) return json(res, 404, { error: 'Rota de agendamento desconhecida.' })
        const id = parts[1], action = parts[2]
        if (req.method === 'GET' && id && action === 'instructions') {
          const task = schedules.list().find((t) => t.id === id)
          return task ? json(res, 200, scheduleInstructions(task)) : json(res, 404, { error: 'Agendamento não encontrado.' })
        }
        if (req.method === 'GET' && !action) {
          if (!id) return json(res, 200, { schedules: schedules.list() })
          const task = schedules.list().find((t) => t.id === id)
          return task ? json(res, 200, task) : json(res, 404, { error: 'Agendamento não encontrado.' })
        }
        if ((req.method === 'POST' && !id) || (req.method === 'PUT' && id && !action)) {
          let body: unknown
          try { body = JSON.parse(await readBody(req)) } catch { return json(res, 400, { error: 'Envie um objeto JSON válido.' }) }
          if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { error: 'Envie um objeto JSON.' })
          const data = body as Record<string, unknown>
          const agent = typeof data.agentUid === 'string' ? backend.scheduleAgent?.(data.agentUid) : null
          if (!agent?.sessionId) return json(res, 400, { error: 'Informe o agentUid desta conversa ativa. O agendamento precisa de uma sessão de origem.' })
          const previous = id ? schedules.list().find((t) => t.id === id) : undefined
          if (previous?.sessionId && previous.sessionId !== agent.sessionId) return json(res, 409, { error: 'Edite este agendamento pela conversa de origem.' })
          const input = { ...previous, ...data, sessionId: agent.sessionId, provider: agent.provider, cwd: agent.cwd,
            model: agent.model, effort: agent.effort, mode: agent.mode === 'plan' ? 'plan' : 'full' }
          return json(res, id ? 200 : 201, id ? schedules.update(id, input) : schedules.create(input))
        }
        if (req.method === 'DELETE' && id && !action) {
          schedules.remove(id)
          return json(res, 200, { removed: true })
        }
        if (req.method === 'POST' && id) {
          if (action === 'pause' || action === 'resume') return json(res, 200, schedules.enable(id, action === 'resume'))
          if (action === 'run') return json(res, 202, schedules.run(id))
        }
        return json(res, 405, { error: 'Use GET/POST /schedules, GET/PUT/DELETE /schedules/{id}, POST /schedules/{id}/{pause,resume,run}.' })
      }
      if (parts[0] === 'simulators') {
        const sim = backend.simulators
        if (!sim) return json(res, 503, { error: 'Controle de simuladores indisponível nesta instância.' })
        if (parts.length === 1) {
          if (req.method !== 'GET') return json(res, 405, { error: 'Use GET para descobrir os simuladores.' })
          return json(res, 200, await sim.list())
        }
        const id = parts[1], action = parts[2]
        if (parts.length !== 3 || !id || id.length > 200) return json(res, 404, { error: 'Use /simulators/{id}/{start,stop,screenshot,action,install,launch,open-url}.' })
        if (action === 'screenshot') {
          if (req.method !== 'GET') return json(res, 405, { error: 'Use GET para capturar a tela.' })
          const png = await sim.screenshot(id)
          if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47) return json(res, 502, { error: 'O simulador não retornou um PNG válido.' })
          res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length, 'Cache-Control': 'no-store', 'X-Image-Width': png.readUInt32BE(16), 'X-Image-Height': png.readUInt32BE(20) })
          res.end(png)
          return
        }
        if (!['start', 'stop', 'action', 'install', 'launch', 'open-url'].includes(action)) return json(res, 404, { error: 'Operação de simulador desconhecida.' })
        if (req.method !== 'POST') return json(res, 405, { error: 'Use POST para esta operação.' })
        if (action === 'start') return json(res, 200, await sim.start(id))
        if (action === 'stop') { await sim.stop(id); return json(res, 200, { stopped: true }) }
        let body: unknown
        try { body = JSON.parse(await readBody(req)) } catch { return json(res, 400, { error: 'Envie um objeto JSON válido.' }) }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { error: 'Envie um objeto JSON.' })
        const data = body as Record<string, unknown>
        if (action === 'action') {
          if (!validSimulatorAction(body)) return json(res, 400, { error: 'Ação inválida. Coordenadas devem estar entre 0 e 1; text aceita ASCII de até 1000 caracteres.' })
          await sim.action(id, body)
          return json(res, 200, { applied: true })
        }
        if (action === 'install') {
          if (typeof data.path !== 'string' || !data.path.trim() || data.path.length > 4096) return json(res, 400, { error: 'Informe path absoluto para o .app ou .apk.' })
          return json(res, 200, await sim.install(id, data.path))
        }
        if (action === 'launch') {
          if (typeof data.appId !== 'string' || !/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+$/.test(data.appId) || data.appId.length > 255) return json(res, 400, { error: 'appId inválido.' })
          return json(res, 200, await sim.launch(id, data.appId))
        }
        if (typeof data.url !== 'string' || !data.url.trim() || data.url.length > 4096) return json(res, 400, { error: 'Informe uma URL válida.' })
        return json(res, 200, await sim.openUrl(id, data.url))
      }
      if (parts[0] === 'recording') {
        const rec = backend.recording
        if (!rec) return json(res, 503, { error: 'Gravação de tela indisponível neste computador (só no macOS).' })
        const action = parts[1] ?? ''
        if (parts.length > 2) return json(res, 404, { error: 'Use /recording, /recording/sources ou /recording/{start,narrate,pause,resume,stop,export}.' })
        // a operação pode não caber no estado atual (sem gravação, sem permissão, voz não instalada): o motivo volta no erro
        const run = async (work: () => Promise<unknown>) => {
          try { return json(res, 200, await work()) } catch (e) { return json(res, 409, { error: String((e as Error)?.message ?? e) }) }
        }
        if (!action || action === 'sources') {
          if (req.method !== 'GET') return json(res, 405, { error: 'Use GET.' })
          return action ? run(() => rec.sources()) : run(async () => ({
            ...rec.state(), recordings: (await rec.list()).slice(0, 5),
            narration: (await rec.voices()).map((v) => ({ language: v.language, name: v.name, ready: v.ready }))
          }))
        }
        if (!['start', 'narrate', 'pause', 'resume', 'stop', 'export'].includes(action)) return json(res, 404, { error: 'Operação de gravação desconhecida.' })
        if (req.method !== 'POST') return json(res, 405, { error: 'Use POST para esta operação.' })
        if (action === 'pause') return run(() => rec.pause())
        if (action === 'resume') return run(() => rec.resume())
        if (action === 'stop') return run(() => rec.stop())
        let data: Record<string, unknown>
        try {
          const parsed: unknown = JSON.parse((await readBody(req)) || '{}')
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error()
          data = parsed as Record<string, unknown>
        } catch { return json(res, 400, { error: 'Envie um objeto JSON válido.' }) }
        if (action === 'start') {
          if (data.source !== undefined && !validRecordingSource(data.source)) return json(res, 400, { error: 'source inválido. Use {"kind":"display","displayId":N} ou {"kind":"window","windowId":N}, com ids de GET /recording/sources.' })
          if (data.microphoneId !== undefined && typeof data.microphoneId !== 'string') return json(res, 400, { error: 'microphoneId inválido. Use um id de microphones em GET /recording/sources.' })
          const language = data.language
          if (language !== undefined && !isNarrationLanguage(language)) return json(res, 400, { error: `language inválido. Idiomas de narração: ${NARRATION_LANGUAGES.join(', ')}.` })
          return run(() => rec.start({
            source: data.source as RecordingStartOptions['source'], microphone: data.microphone === true || !!data.microphoneId,
            microphoneId: (data.microphoneId as string | undefined) || null, systemAudio: data.systemAudio === true,
            ...(language ? { language } : {})
          }))
        }
        if (action === 'narrate') {
          if (typeof data.text !== 'string' || !data.text.trim()) return json(res, 400, { error: 'Informe text com a fala.' })
          const text = data.text
          return run(() => rec.narrate(text))
        }
        if (data.id !== undefined && typeof data.id !== 'string') return json(res, 400, { error: 'id inválido.' })
        if (data.path !== undefined && typeof data.path !== 'string') return json(res, 400, { error: 'path inválido.' })
        return run(() => rec.export(data.id as string | undefined, data, data.path as string | undefined))
      }
      if (parts[0] !== 'services') return json(res, 404, { error: 'Rota desconhecida. Rotas: GET /services, POST /services (cadastrar), GET /services/{nome}, POST /services/{nome}/start?wait=30, POST /services/{nome}/stop, GET /services/{nome}/log?lines=40' })
      const list = backend.services()
      const stateOf = (id: string) => backend.states().find((x) => x.id === id)
      if (parts.length === 1) {
        if (req.method === 'POST') {
          // cadastro: nome, comando e pasta; sem repetir um nome que já existe (um agente tentando de novo não duplica)
          let body: Record<string, unknown>
          try {
            body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>
          } catch {
            return json(res, 400, { error: 'Corpo inválido: mande JSON com name, command e, se quiser, cwd e autostart.' })
          }
          const name = String(body.name ?? '').trim().slice(0, 80)
          const command = String(body.command ?? '').trim().slice(0, 4000)
          const cwd = String(body.cwd ?? '').trim()
          if (!name || !command) return json(res, 400, { error: 'Faltou name ou command.' })
          const dup = resolveService(list, name)
          if (dup) return json(res, 409, { error: `Já existe um serviço chamado "${dup.name}".`, ...serviceView(dup, stateOf(dup.id)) })
          const created = await backend.create({ name, command, cwd, autostart: body.autostart === true })
          return json(res, 201, { ...serviceView(created, undefined), created: true })
        }
        if (req.method !== 'GET') return json(res, 405, { error: 'Use GET, ou POST para cadastrar.' })
        return json(res, 200, { services: list.map((s) => serviceView(s, stateOf(s.id))) })
      }
      const s = resolveService(list, parts[1])
      if (!s) return json(res, 404, { error: `Serviço "${parts[1]}" não encontrado. Cadastrados: ${list.map((x) => x.name).join(', ') || 'nenhum'}.` })
      const action = parts[2] ?? ''
      if (!action) {
        if (req.method !== 'GET') return json(res, 405, { error: 'Use GET.' })
        return json(res, 200, serviceView(s, stateOf(s.id)))
      }
      if (action === 'start') {
        if (req.method !== 'POST') return json(res, 405, { error: 'Use POST.' })
        await backend.start(s.id)
        // espera (até `wait` segundos) o serviço abrir uma porta ou sair: quem chama quer usá-lo logo em seguida
        const wait = Math.min(120, Math.max(0, Number(url.searchParams.get('wait') ?? 20) || 0))
        const end = Date.now() + wait * 1000
        let st = stateOf(s.id)
        while (Date.now() < end && st?.status === 'running' && !st.ports?.length) {
          await sleep(500)
          st = stateOf(s.id)
        }
        const view = serviceView(s, st)
        return json(res, 200, { ...view, ready: view.status === 'running' && view.ports.length > 0, log: backend.output(s.id, 20) })
      }
      if (action === 'stop') {
        if (req.method !== 'POST') return json(res, 405, { error: 'Use POST.' })
        backend.stop(s.id)
        await sleep(300)
        return json(res, 200, serviceView(s, stateOf(s.id)))
      }
      if (action === 'log') {
        if (req.method !== 'GET') return json(res, 405, { error: 'Use GET.' })
        const lines = Math.min(400, Math.max(1, Number(url.searchParams.get('lines') ?? 40) || 40))
        return json(res, 200, { ...serviceView(s, stateOf(s.id)), log: backend.output(s.id, lines) })
      }
      return json(res, 404, { error: `Ação "${action}" desconhecida. Ações: start, stop, log.` })
    } catch (e) {
      json(res, e instanceof ScheduleError ? e.status : 500, { error: String((e as Error)?.message ?? e) })
    }
  })
  server = srv
  return new Promise((resolve, reject) => {
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      info = { port: (srv.address() as AddressInfo).port, token }
      resolve(info)
    })
  })
}

export function stopAgentApi() {
  server?.close()
  server = null
  info = null
}
