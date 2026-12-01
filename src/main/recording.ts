import { app, nativeImage, screen, shell, Tray, webContents, type BrowserWindow } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import {
  autoZooms, clockLabel, displayDetail, displayPlacement, exportFileName, NARRATION_LANGUAGE_NAMES, exportPlan, IDLE_RECORDING, parseExportOptions, recordingElapsedMs, wavDurationMs, zoomClicks,
  type InteractionEvent, type NarrationLanguage, type RecordingExportOptions, type RecordingNarration, type RecordingSession, type RecordingSource,
  type RecordingSources, type RecordingStartOptions, type RecordingState
} from '../shared/recording'
import * as voice from './voice'

/**
 * Gravação de tela. A captura é do ajudante nativo `ovseer-record` (ScreenCaptureKit, cópia do ajudante do
 * ScreenRx), com quem este módulo conversa por linhas JSON no stdin/stdout. Cada gravação é uma pasta em
 * ~/Movies/Ovseer com a tela (screen.mp4), as trilhas de áudio, a telemetria do ponteiro (de onde sai o zoom
 * automático) e, quando um agente narra, as falas em WAV. A exportação junta tudo num MP4 com a velocidade e a
 * compactação escolhidas (`ovseer-record export`).
 */

const FILES = {
  manifest: 'session.json',
  screen: 'screen.mp4',
  microphone: 'microphone.m4a',
  systemAudio: 'system.m4a',
  cursor: 'cursor.json',
  interactions: 'interactions.json'
} as const
/**
 * O Ovseer nunca é o assunto da gravação: suas janelas (do processo principal do Electron) ficam fora da gravação
 * de uma tela, onde aparece o que está atrás delas, fora da lista de janelas, e um clique nelas não vira zoom.
 */
const ownPids = (): number[] => [process.pid]
/** Quadros por segundo da captura: os mesmos da exportação */
const CAPTURE_FPS = 30
const CURSOR_SAMPLE_HZ = 30
const TIMEOUT_MS = { default: 10_000, sources: 20_000, start: 15_000, stop: 60_000, permission: 120_000 } as const

function binary(): string | null {
  if (process.platform !== 'darwin') return null
  const file = app.isPackaged
    ? path.join(process.resourcesPath, 'native', 'ovseer-record')
    : path.join(app.getAppPath(), 'dist-native', 'darwin', 'ovseer-record')
  return existsSync(file) ? file : null
}

/** Gravar a tela existe só no macOS, com o ajudante presente */
export const recordingAvailable = (): boolean => !!binary()

/** Pasta das gravações, à vista do usuário */
const root = (): string => path.join(app.getPath('videos'), 'Ovseer')
export const recordingsFolder = root

// ---------- ajudante nativo ----------

interface HelperFailure {
  code: string
  message: string
}

/** O ajudante respondeu com erro */
class HelperError extends Error {
  constructor(readonly failure: HelperFailure) {
    super(failure.message)
  }
}

const HELPER_MESSAGES: Record<string, string> = {
  'permission-denied': 'O macOS ainda não permite ao Ovseer gravar a tela.',
  'source-unavailable': 'A tela ou janela escolhida não está mais disponível.',
  'no-frames': 'A fonte escolhida não produziu imagem. Confira se a janela está aberta e visível.',
  'disk-full': 'O disco ficou cheio durante a gravação.',
  'stopped-by-system': 'A gravação foi interrompida pelo macOS.',
  'microphone-permission-denied': 'O macOS ainda não permite ao Ovseer usar o microfone.',
  'device-unavailable': 'O microfone escolhido não está disponível.',
  'invalid-state': 'A gravação não está no estado esperado para essa operação.'
}

/** Erro do ajudante nas palavras do usuário */
function friendly(error: unknown): Error {
  if (error instanceof HelperError) return new Error(HELPER_MESSAGES[error.failure.code] ?? `A gravação falhou: ${error.failure.message}`)
  return error instanceof Error ? error : new Error(String(error))
}

interface Pending {
  resolve: (result: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

let helper: ChildProcess | null = null
let nextRequest = 1
const pending = new Map<string, Pending>()

function rejectPending(error: Error) {
  for (const request of pending.values()) {
    clearTimeout(request.timer)
    request.reject(error)
  }
  pending.clear()
}

function ensureHelper(): ChildProcess {
  if (helper) return helper
  const bin = binary()
  if (!bin) throw new Error('A gravação de tela só está disponível no macOS.')
  const child = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] })
  helper = child
  const decoder = new StringDecoder('utf8')
  let buffer = ''
  child.stdout?.on('data', (chunk: Buffer) => {
    buffer += decoder.write(chunk)
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) if (line.trim()) onHelperLine(line)
  })
  child.stderr?.on('data', (chunk: Buffer) => console.warn('Gravação de tela:', chunk.toString().trim()))
  // escrever num ajudante que já morreu cai aqui; quem avisa é a saída do processo
  child.stdin?.on('error', () => undefined)
  const gone = (reason: string) => {
    if (helper !== child) return
    helper = null
    rejectPending(new Error(`O gravador de tela encerrou (${reason}).`))
    onHelperGone()
  }
  child.on('error', (e) => gone(e.message))
  child.on('exit', (code, signal) => gone(`código ${code ?? '-'}, sinal ${signal ?? '-'}`))
  return child
}

function onHelperLine(line: string) {
  let message: Record<string, unknown>
  try { message = JSON.parse(line) as Record<string, unknown> } catch { return }
  if (message.type === 'response') {
    const request = pending.get(String(message.id))
    if (!request) return
    pending.delete(String(message.id))
    clearTimeout(request.timer)
    if (message.ok) request.resolve(message.result)
    else request.reject(new HelperError((message.error as HelperFailure | undefined) ?? { code: 'unknown', message: 'sem detalhes' }))
  } else if (message.type === 'event' && message.name === 'recording.interrupted') {
    void onInterrupted(message.payload as { error: HelperFailure; result?: StopResult | null })
  } else if (message.type === 'log' && (message.level === 'warn' || message.level === 'error')) {
    console.warn('Gravação de tela:', message.message, message.data ?? '')
  }
}

function request<Result>(method: string, params?: unknown, timeoutMs: number = TIMEOUT_MS.default): Promise<Result> {
  let child: ChildProcess
  try { child = ensureHelper() } catch (e) { return Promise.reject(e as Error) }
  const id = String(nextRequest++)
  return new Promise<Result>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`O gravador de tela não respondeu a tempo (${method}).`))
    }, timeoutMs)
    pending.set(id, { resolve: (result) => resolve(result as Result), reject, timer })
    child.stdin?.write(`${JSON.stringify(params === undefined ? { id, method } : { id, method, params })}\n`)
  })
}

/** Fecha o ajudante: com o stdin fechado ele finaliza o que estiver gravando e sai sozinho */
function disposeHelper() {
  const child = helper
  if (!child) return
  helper = null
  rejectPending(new Error('O gravador de tela foi encerrado.'))
  child.stdin?.end()
  const timer = setTimeout(() => child.kill('SIGKILL'), 10_000)
  child.once('exit', () => clearTimeout(timer))
}

// ---------- estado ----------

interface StopResult {
  durationMs: number
  fileSizeBytes: number
  widthPx: number
  heightPx: number
  microphone?: { fileSizeBytes: number } | null
  systemAudio?: { fileSizeBytes: number } | null
}

interface Active {
  id: string
  dir: string
  label: string
  by: 'user' | 'agent'
  createdAt: string
  paused: boolean
  /** Tempo de gravação no instante `at` */
  elapsedMs: number
  at: number
  narration: RecordingNarration[]
  /** Idioma em que o agente narra esta gravação */
  language: NarrationLanguage
}

let active: Active | null = null
let transition: 'starting' | 'stopping' | null = null
let exporting: { id: string; fraction: number; child: ChildProcess } | null = null
let lastExport: { id: string; path?: string; sizeBytes?: number; error?: string } | null = null
let tray: Tray | null = null
let trayTimer: ReturnType<typeof setInterval> | undefined
let mainWindow: () => BrowserWindow | null = () => null

/** `main`: a janela principal, para voltar a ela (e à exportação) quando a gravação para pela barra de menus */
export function setupRecording(options: { main: () => BrowserWindow | null }) {
  mainWindow = options.main
}

export function recordingState(): RecordingState {
  const exportState = exporting ? { id: exporting.id, fraction: exporting.fraction } : null
  if (!active) return { ...IDLE_RECORDING, status: transition === 'starting' ? 'starting' : 'idle', at: Date.now(), exporting: exportState }
  return {
    status: transition === 'stopping' ? 'stopping' : active.paused ? 'paused' : 'recording',
    elapsedMs: active.elapsedMs,
    at: active.at,
    label: active.label,
    by: active.by,
    exporting: exportState
  }
}

/** Resultado da última exportação, para quem acompanha pela API sem ficar preso ao pedido */
export const lastRecordingExport = () => lastExport

function broadcast(channel: string, value: unknown) {
  for (const wc of webContents.getAllWebContents()) if (!wc.isDestroyed()) wc.send(channel, value)
}
/** Há uma gravação em andamento (mesmo pausada)? */
export const recordingActive = (): boolean => !!active
let activeListener: ((on: boolean) => void) | undefined
let lastActive = false
/** Avisa quando uma gravação começa ou termina (a extensão do Chrome mantém o ponteiro do agente à vista nela) */
export function watchRecordingActive(listener: (on: boolean) => void) {
  activeListener = listener
}
const changed = () => {
  broadcast('recording:changed', recordingState())
  updateTray()
  if (lastActive !== !!active) {
    lastActive = !!active
    activeListener?.(lastActive)
  }
}

/** Na barra de menus enquanto grava: mostra o tempo e para a gravação com um clique, de qualquer aplicativo */
function updateTray() {
  if (!active) {
    clearInterval(trayTimer)
    trayTimer = undefined
    tray?.destroy()
    tray = null
    return
  }
  if (!tray) {
    tray = new Tray(nativeImage.createEmpty())
    tray.setToolTip('Parar a gravação de tela do Ovseer')
    tray.on('click', () => {
      stopRecording('user').then(() => {
        const win = mainWindow()
        if (win && !win.isDestroyed()) win.show()
      }).catch((e) => console.error('Não foi possível parar a gravação:', e))
    })
    trayTimer = setInterval(() => updateTray(), 1000)
  }
  tray.setTitle(`${active.paused ? '⏸' : '⏹'} ${clockLabel(recordingElapsedMs(recordingState(), Date.now()))}`)
}

// ---------- gravações em disco ----------

const validId = (id: string): boolean => /^gravacao-\d{8}-\d{6}(-\d+)?$/.test(id)
const sessionDir = (id: string): string => {
  if (!validId(id)) throw new Error('Gravação desconhecida.')
  return path.join(root(), id)
}

async function readSession(id: string): Promise<RecordingSession | null> {
  try {
    const { status, ...session } = JSON.parse(await fsp.readFile(path.join(sessionDir(id), FILES.manifest), 'utf8')) as RecordingSession & { status?: string }
    // uma pasta ainda marcada como "recording" é de uma gravação em curso ou interrompida com o app fechando
    return status === 'completed' && session.id === id ? session : null
  } catch { return null }
}

/** Gravações prontas, da mais recente para a mais antiga */
export async function listRecordings(limit = 20): Promise<RecordingSession[]> {
  let names: string[]
  try { names = await fsp.readdir(root()) } catch { return [] }
  const sessions = await Promise.all(names.filter(validId).sort().reverse().slice(0, limit * 2).map(readSession))
  return sessions.filter((s): s is RecordingSession => !!s).slice(0, limit)
}

async function writeManifest(dir: string, data: object) {
  const file = path.join(dir, FILES.manifest)
  await fsp.writeFile(`${file}.tmp`, JSON.stringify(data, null, 2))
  await fsp.rename(`${file}.tmp`, file)
}

async function readInteractions(dir: string): Promise<InteractionEvent[]> {
  try {
    const data = JSON.parse(await fsp.readFile(path.join(dir, FILES.interactions), 'utf8')) as unknown
    return Array.isArray(data) ? (data as InteractionEvent[]) : []
  } catch { return [] }
}

// ---------- fontes e permissões ----------

interface HelperSources {
  displays: { displayId: number; name: string; isMain: boolean; widthPx: number; heightPx: number; scaleFactor: number; thumbnailDataUrl?: string | null }[]
  windows: { windowId: number; title: string; appName: string; widthPx: number; heightPx: number; thumbnailDataUrl?: string | null }[]
}
/** Largura pedida para a miniatura de cada tela e janela (desenhada com metade disso, para telas Retina) */
const THUMBNAIL_WIDTH_PX = 240
const thumbnail = (value: string | null | undefined): string | null => (value?.startsWith('data:image/jpeg;base64,') ? value : null)
interface HelperPermissions {
  screenRecording: boolean
  microphone: 'granted' | 'denied' | 'undetermined'
  responsibleExecutable?: string | null
}

/** O nome que aparece em Ajustes do Sistema: o próprio Ovseer ou, em desenvolvimento, quem o abriu */
function granteeName(permissions: HelperPermissions): string {
  const responsible = permissions.responsibleExecutable ?? ''
  return /(?:^|\/)([^/]+)\.app(?:\/|$)/.exec(responsible)?.[1] ?? (path.basename(responsible) || 'Ovseer')
}

/** Endereço da tela de Ajustes do Sistema onde a gravação de tela é permitida */
export const SCREEN_RECORDING_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'

async function ensureScreenPermission() {
  let permissions = await request<HelperPermissions>('permissions.status')
  if (permissions.screenRecording) return
  // a primeira chamada mostra o aviso do sistema; depois só informa o estado
  permissions = await request<HelperPermissions>('permissions.requestScreenRecording', undefined, TIMEOUT_MS.permission)
  if (permissions.screenRecording) return
  // o macOS guarda a resposta por processo: o próximo pedido precisa de um ajudante novo para enxergar a permissão
  disposeHelper()
  throw new Error(`O macOS ainda não permite gravar a tela. Em Ajustes do Sistema > Privacidade e Segurança > Gravação de Tela e Áudio do Sistema, permita ${granteeName(permissions)} e tente de novo.`)
}

async function ensureMicrophonePermission() {
  let permissions = await request<HelperPermissions>('permissions.status')
  if (permissions.microphone === 'undetermined') permissions = await request<HelperPermissions>('permissions.requestMedia', undefined, TIMEOUT_MS.permission)
  if (permissions.microphone !== 'granted') {
    throw new Error(`O macOS ainda não permite usar o microfone. Em Ajustes do Sistema > Privacidade e Segurança > Microfone, permita ${granteeName(permissions)}.`)
  }
}

/**
 * Telas e janelas que dá para gravar, e os microfones. `thumbnails`: com a miniatura do que está em cada uma agora
 * (para a tela de escolha; leva alguns décimos de segundo a mais e não interessa a quem só precisa dos ids).
 */
export async function recordingSources(thumbnails = false): Promise<RecordingSources> {
  await ensureScreenPermission()
  try {
    const [result, devices] = await Promise.all([
      request<HelperSources>('sources.list', { excludePids: ownPids(), includeWindows: true, ...(thumbnails ? { thumbnailMaxWidth: THUMBNAIL_WIDTH_PX } : {}) }, TIMEOUT_MS.sources),
      request<{ microphones: { id: string; name: string; isDefault: boolean }[] }>('devices.list')
    ])
    // no macOS o id de tela do Electron é o do sistema, o mesmo das fontes
    const arrangement = screen.getAllDisplays().map((display) => ({ displayId: display.id, bounds: display.bounds }))
    const mainId = result.displays.find((d) => d.isMain)?.displayId ?? null
    return {
      displays: result.displays.map((d) => ({
        displayId: d.displayId, name: d.name, isMain: d.isMain, widthPx: d.widthPx, heightPx: d.heightPx,
        detail: displayDetail(d, displayPlacement(d.displayId, mainId, arrangement)), thumbnail: thumbnail(d.thumbnailDataUrl)
      })),
      windows: result.windows.map((w) => ({ windowId: w.windowId, title: w.title, appName: w.appName, widthPx: w.widthPx, heightPx: w.heightPx, thumbnail: thumbnail(w.thumbnailDataUrl) })),
      microphones: devices.microphones.map((m) => ({ id: m.id, name: m.name, isDefault: m.isDefault }))
    }
  } catch (e) { throw friendly(e) }
}

// ---------- gravar ----------

function newSessionId(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const base = `gravacao-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  let id = base
  for (let n = 2; existsSync(path.join(root(), id)); n++) id = `${base}-${n}`
  return id
}

/**
 * Confere se dá para narrar no idioma. Quando falta a voz, nada é baixado por conta própria: o Ovseer mostra o
 * pedido na tela para o usuário decidir, e quem chamou recebe o motivo.
 */
async function ensureNarrationVoice(language: NarrationLanguage) {
  const status = await voice.narrationVoice(language)
  if (status.ready) return
  broadcast('recording:voiceNeeded', language)
  const name = NARRATION_LANGUAGE_NAMES[language]
  throw new Error(status.missing === 'system'
    ? `A voz em ${name} do macOS não está instalada neste computador. O Ovseer mostrou ao usuário como adicioná-la nos Ajustes do Sistema: aguarde ele concluir e tente de novo.`
    : `A voz em ${name} ainda não está instalada neste computador. O Ovseer abriu na tela o pedido para o usuário baixá-la (cerca de ${status.sizeMb} MB): aguarde ele concluir e tente de novo. Não inicie a gravação antes disso.`)
}

export async function startRecording(options: RecordingStartOptions, by: 'user' | 'agent'): Promise<RecordingState> {
  if (active || transition) throw new Error('Já existe uma gravação de tela em andamento.')
  transition = 'starting'
  changed()
  let dir: string | null = null
  try {
    // quem informa o idioma vai narrar: a voz tem de estar pronta antes de a gravação começar
    if (options.language) await ensureNarrationVoice(options.language)
    const sources = await recordingSources()
    if (options.microphone) await ensureMicrophonePermission()
    let source: RecordingSource
    let label: string
    if (options.source?.kind === 'window') {
      const wanted = options.source.windowId
      const window = sources.windows.find((w) => w.windowId === wanted)
      if (!window) throw new Error('A janela escolhida não está mais disponível.')
      source = { kind: 'window', windowId: window.windowId }
      label = `${window.appName} — ${window.title}`
    } else {
      const wanted = options.source?.displayId
      const display = wanted === undefined ? sources.displays.find((d) => d.isMain) ?? sources.displays[0] : sources.displays.find((d) => d.displayId === wanted)
      if (!display) throw new Error('A tela escolhida não está mais disponível.')
      source = { kind: 'display', displayId: display.displayId }
      label = display.name
    }
    await fsp.mkdir(root(), { recursive: true })
    const id = newSessionId()
    dir = path.join(root(), id)
    await fsp.mkdir(dir)
    const createdAt = new Date().toISOString()
    await writeManifest(dir, { id, createdAt, status: 'recording', label })
    await request('recording.start', {
      outputPath: path.join(dir, FILES.screen),
      source,
      excludePids: ownPids(),
      fps: CAPTURE_FPS,
      // sem editor para desenhar o ponteiro depois: ele já vai na imagem
      showCursor: true,
      telemetry: { cursorPath: path.join(dir, FILES.cursor), interactionsPath: path.join(dir, FILES.interactions), sampleRateHz: CURSOR_SAMPLE_HZ },
      ...(options.microphone ? { microphone: { deviceId: options.microphoneId || null, outputPath: path.join(dir, FILES.microphone) } } : {}),
      ...(options.systemAudio ? { systemAudio: { outputPath: path.join(dir, FILES.systemAudio) } } : {})
    }, TIMEOUT_MS.start)
    active = { id, dir, label, by, createdAt, paused: false, elapsedMs: 0, at: Date.now(), narration: [], language: options.language ?? 'pt' }
  } catch (e) {
    if (dir) await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined)
    throw friendly(e)
  } finally {
    transition = null
    changed()
  }
  return recordingState()
}

async function mark(method: 'recording.pause' | 'recording.resume'): Promise<RecordingState> {
  const current = active
  if (!current || transition) throw new Error('Não há gravação de tela em andamento.')
  try {
    const { recordingTimeMs } = await request<{ recordingTimeMs: number }>(method)
    current.paused = method === 'recording.pause'
    current.elapsedMs = recordingTimeMs
    current.at = Date.now()
  } catch (e) { throw friendly(e) }
  changed()
  return recordingState()
}
export const pauseRecording = () => mark('recording.pause')
export const resumeRecording = () => mark('recording.resume')

/**
 * Um clique que não passou pelo ponteiro do sistema (o agente clicando numa página pela extensão do Chrome), em
 * pontos de tela. Entra na telemetria como os cliques reais, para a exportação aproximar a imagem ali.
 */
export function markRecordingClick(x: number, y: number) {
  if (!active || active.paused || transition || !Number.isFinite(x) || !Number.isFinite(y)) return
  request('recording.click', { x, y }).catch(() => undefined)
}

/** Fecha a sessão em disco com o que o ajudante gravou */
async function finish(current: Active, result: StopResult): Promise<RecordingSession> {
  const clicks = zoomClicks(await readInteractions(current.dir), result.durationMs).length
  let narrationBytes = 0
  for (const clip of current.narration) narrationBytes += (await fsp.stat(path.join(current.dir, clip.file)).catch(() => null))?.size ?? 0
  const session: RecordingSession = {
    id: current.id,
    createdAt: current.createdAt,
    label: current.label,
    durationMs: Math.round(result.durationMs),
    widthPx: result.widthPx,
    heightPx: result.heightPx,
    sizeBytes: result.fileSizeBytes + (result.microphone?.fileSizeBytes ?? 0) + (result.systemAudio?.fileSizeBytes ?? 0) + narrationBytes,
    microphone: !!result.microphone,
    systemAudio: !!result.systemAudio,
    narration: current.narration.filter((clip) => clip.startMs < result.durationMs),
    clicks
  }
  await writeManifest(current.dir, { ...session, status: 'completed' })
  return session
}

/** Para a gravação e devolve a sessão pronta. `by`: quem parou (a tela só abre a exportação quando foi o usuário) */
export async function stopRecording(by: 'user' | 'agent'): Promise<RecordingSession> {
  const current = active
  if (!current || transition) throw new Error('Não há gravação de tela em andamento.')
  transition = 'stopping'
  changed()
  voice.cancelNarration()
  try {
    const result = await request<StopResult>('recording.stop', undefined, TIMEOUT_MS.stop)
    const session = await finish(current, result)
    active = null
    broadcast('recording:finished', { session, by })
    return session
  } catch (e) {
    // sem resposta do ajudante não há o que retomar: a captura é encerrada e a gravação, dada como perdida
    active = null
    disposeHelper()
    throw friendly(e)
  } finally {
    transition = null
    changed()
  }
}

/** O macOS encerrou a captura sozinho (a janela fechou, a tela saiu, o usuário parou pelo sistema) */
async function onInterrupted(payload: { error: HelperFailure; result?: StopResult | null }) {
  const current = active
  if (!current) return
  active = null
  voice.cancelNarration()
  const reason = friendly(new HelperError(payload.error)).message
  try {
    if (payload.result) {
      const session = await finish(current, payload.result)
      broadcast('recording:finished', { session, by: 'user', notice: `${reason} O que foi gravado até ali ficou salvo.` })
    } else {
      await fsp.rm(current.dir, { recursive: true, force: true })
      broadcast('recording:error', reason)
    }
  } catch (e) {
    broadcast('recording:error', String((e as Error).message ?? e))
  }
  changed()
}

/** O ajudante morreu com uma gravação em curso */
function onHelperGone() {
  if (!active) return
  active = null
  transition = null
  voice.cancelNarration()
  broadcast('recording:error', 'O gravador de tela encerrou inesperadamente e a gravação foi perdida.')
  changed()
}

// ---------- narração ----------

/**
 * O agente fala `text` durante a gravação, no idioma escolhido ao iniciar (português: a voz da conversa por voz). A fala toca em voz alta e o WAV
 * fica na sessão, marcado no tempo em que começou: na exportação ele entra direto no áudio do vídeo. Resolve
 * quando a fala termina, para o agente só seguir depois dela.
 */
export async function narrateRecording(text: string): Promise<RecordingNarration> {
  const current = active
  if (!current || transition) throw new Error('Não há gravação de tela em andamento: inicie a gravação antes de narrar.')
  if (current.paused) throw new Error('A gravação está pausada: retome antes de narrar.')
  await ensureNarrationVoice(current.language)
  const file = `narracao-${String(current.narration.length + 1).padStart(3, '0')}-${Date.now()}.wav`
  const target = path.join(current.dir, file)
  let startMs = -1
  try {
    await voice.narrate(text, target, async () => {
      startMs = (await request<{ recordingTimeMs: number }>('recording.time')).recordingTimeMs
    }, current.language)
    if (startMs < 0) throw new Error('A fala não chegou a tocar.')
    const clip: RecordingNarration = { file, startMs: Math.round(startMs), durationMs: Math.round(wavDurationMs(await fsp.readFile(target))), text: text.trim() }
    // a gravação pode ter parado enquanto a fala tocava: o trecho ainda vale se começou dentro dela
    current.narration.push(clip)
    return clip
  } catch (e) {
    await fsp.rm(target, { force: true }).catch(() => undefined)
    throw friendly(e)
  }
}

// ---------- exportar ----------

/** Pasta e nome sugeridos para o arquivo exportado */
export function suggestedExportPath(session: RecordingSession, options: RecordingExportOptions, dir = app.getPath('videos')): string {
  return path.join(dir, exportFileName(session.label, session.createdAt, options.speed))
}

/**
 * Exporta uma gravação para `output` (MP4). Um arquivo que já exista ali é substituído só no fim, quando o novo
 * está completo.
 */
export async function exportRecording(id: string, rawOptions: unknown, output: string): Promise<{ path: string; sizeBytes: number }> {
  const bin = binary()
  if (!bin) throw new Error('A gravação de tela só está disponível no macOS.')
  if (exporting) throw new Error('Já existe uma exportação em andamento.')
  const session = await readSession(id)
  if (!session) throw new Error('Gravação não encontrada.')
  if (!path.isAbsolute(output) || path.extname(output).toLowerCase() !== '.mp4') throw new Error('Informe um caminho absoluto terminado em .mp4 para o arquivo exportado.')
  const options = parseExportOptions(rawOptions)
  const dir = sessionDir(id)
  const plan = exportPlan({ width: session.widthPx, height: session.heightPx }, session.durationMs, options)
  const audio = [
    ...(session.microphone ? [{ path: path.join(dir, FILES.microphone), startMs: 0 }] : []),
    ...(session.systemAudio ? [{ path: path.join(dir, FILES.systemAudio), startMs: 0 }] : []),
    ...session.narration.map((clip) => ({ path: path.join(dir, clip.file), startMs: clip.startMs }))
  ].filter((track) => existsSync(track.path))
  const zooms = options.zoom ? autoZooms(await readInteractions(dir), session.durationMs) : []
  await fsp.mkdir(path.dirname(output), { recursive: true })
  // o ajudante escreve aqui; o arquivo só ganha o nome final quando está completo
  const partial = path.join(path.dirname(output), `.${path.basename(output, '.mp4')}.exportando-${process.pid}.mp4`)
  await fsp.rm(partial, { force: true })
  const jobDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ovseer-export-'))
  const jobFile = path.join(jobDir, 'pedido.json')
  await fsp.writeFile(jobFile, JSON.stringify({
    screen: path.join(dir, FILES.screen), audio, zooms, speed: plan.speed, width: plan.width, height: plan.height, fps: plan.fps,
    codec: plan.codec, videoBitrate: plan.videoBitrate, audioBitrate: plan.audioBitrate, output: partial
  }))
  const child = spawn(bin, ['export', jobFile], { stdio: ['ignore', 'pipe', 'pipe'] })
  const job = { id, fraction: 0, child }
  exporting = job
  lastExport = null
  changed()
  try {
    const sizeBytes = await new Promise<number>((resolve, reject) => {
      let buffer = ''
      let done: number | null = null
      let failure = ''
      let stderr = ''
      child.stdout?.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8')
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          let message: { type?: string; fraction?: number; sizeBytes?: number; message?: string }
          try { message = JSON.parse(line) } catch { continue }
          if (message.type === 'progress' && typeof message.fraction === 'number') {
            job.fraction = message.fraction
            broadcast('recording:changed', recordingState())
          } else if (message.type === 'done') done = message.sizeBytes ?? 0
          else if (message.type === 'error') failure = message.message ?? ''
        }
      })
      child.stderr?.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-2000) })
      child.on('error', reject)
      child.on('close', (code, signal) => {
        if (code === 0 && done !== null) resolve(done)
        else if (code === 130 || signal) reject(new Error('Exportação cancelada.'))
        else reject(new Error(failure || stderr.trim().split('\n').pop() || `A exportação falhou (código ${code}).`))
      })
    })
    await fsp.rename(partial, output)
    lastExport = { id, path: output, sizeBytes }
    return { path: output, sizeBytes }
  } catch (e) {
    await fsp.rm(partial, { force: true }).catch(() => undefined)
    lastExport = { id, error: String((e as Error).message ?? e) }
    throw e
  } finally {
    exporting = null
    fsp.rm(jobDir, { recursive: true, force: true }).catch(() => undefined)
    changed()
  }
}

export function cancelRecordingExport() {
  exporting?.child.kill('SIGTERM')
}

/** Manda a pasta da gravação para o Lixo */
export async function deleteRecording(id: string) {
  if (active?.id === id) throw new Error('Esta gravação ainda está em andamento.')
  if (exporting?.id === id) throw new Error('Esta gravação está sendo exportada.')
  await shell.trashItem(sessionDir(id))
}

export function revealRecording(id: string) {
  const dir = sessionDir(id)
  shell.showItemInFolder(existsSync(path.join(dir, FILES.screen)) ? path.join(dir, FILES.screen) : dir)
}

/** Ao sair do app: o ajudante finaliza o arquivo que estiver gravando e a exportação em curso é abandonada */
export function shutdownRecording() {
  cancelRecordingExport()
  clearInterval(trayTimer)
  tray?.destroy()
  tray = null
  disposeHelper()
}
