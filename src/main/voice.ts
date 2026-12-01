import { app, webContents } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { findBinary, forgetBinary } from './cli'
import { voiceDownloadToken } from './ovseer'
import type { VoiceStatus } from '../shared/types'
import { NARRATION_LANGUAGE_NAMES, NARRATION_LANGUAGES, systemVoiceFor, type NarrationLanguage, type NarrationVoice } from '../shared/recording'

const PHRASE = 'Olá! A voz local está pronta para conversar.'
/** Voz gerada pelo Phonon: o modelo e a voz são baixados uma vez do Hugging Face, só com o aceite do usuário */
interface PhononSpec {
  engine: 'phonon'
  repo: string
  voice: string
  lang: string
  /** O modelo só baixa para uma conta que aceitou os termos dele */
  gated: boolean
  sizeMb: number
  license: string
  /** Frase que o primeiro download sintetiza */
  phrase: string
}
/** Voz do próprio macOS (`say`): nada a baixar pelo Ovseer; quando falta, o usuário a adiciona nos Ajustes */
interface SystemSpec {
  engine: 'system'
  locale: string
  preferred: string
}
/**
 * OmniVoice (o modelo de dublagem do ScreenRx), pelo ajudante nativo `ovseer-voice`: fala qualquer idioma
 * clonando uma gravação de referência. Aqui a referência é a própria Isadora, gerada uma vez pelo Phonon, para a
 * narração em chinês sair com a mesma voz do português. Só em Apple Silicon; sem o ajudante, cai na voz do macOS.
 */
interface OmniSpec {
  engine: 'omnivoice'
  /** Código do idioma para o modelo */
  lang: string
  /** Voz do macOS usada quando o ajudante não existe (Intel, ou compilado sem ele) */
  fallback: SystemSpec
}
/**
 * A voz de cada idioma. Português é a voz das conversas por voz. Inglês usa o modelo aberto do Phonon; os de
 * português e espanhol exigem conta. O Phonon não fala chinês: ali entra o OmniVoice com a voz da Isadora.
 */
const SPECS: Record<NarrationLanguage, PhononSpec | SystemSpec | OmniSpec> = {
  pt: { engine: 'phonon', repo: 'phonon-40m-pt', voice: 'Isadora', lang: 'pt', gated: true, sizeMb: 75, license: 'CC BY-NC 4.0 (não permite uso comercial)', phrase: PHRASE },
  en: { engine: 'phonon', repo: 'phonon-31m-en', voice: 'Harper', lang: 'en', gated: false, sizeMb: 65, license: 'Apache 2.0', phrase: 'Hello! The local voice is ready.' },
  es: { engine: 'phonon', repo: 'phonon-40m-es', voice: 'Regina', lang: 'es', gated: true, sizeMb: 75, license: 'CC BY-NC 4.0 (não permite uso comercial)', phrase: '¡Hola! La voz local está lista.' },
  zh: { engine: 'omnivoice', lang: 'zh', fallback: { engine: 'system', locale: 'zh_CN', preferred: 'Tingting' } }
}
const PT = SPECS.pt as PhononSpec
/** O que o OmniVoice baixa na primeira vez (mlx-community/OmniVoice-4bit); desempacotado, ocupa uns 1,9 GB em disco */
const OMNIVOICE_SIZE_MB = 1143
const OMNIVOICE_URL = 'https://huggingface.co/mlx-community/OmniVoice-4bit'
/** A frase de referência que o OmniVoice ouve para clonar a Isadora; precisa de alguns segundos de fala */
const REFERENCE_PHRASE = 'Olá! Esta é uma gravação de referência da voz, com uma frase um pouco mais longa para servir de exemplo.'
/** Limite de uma fala: acima disso o texto é dividido por quem chama */
export const MAX_TEXT = 800
/** Dono das falas de narração de uma gravação de tela na fila de voz */
const NARRATION_UID = '__narration__'
const MAC_RELEASE = {
  arm64: { file: 'ptts-0.4.0-aarch64-apple-darwin.tar.gz', sha256: '7b26c8b9d98f5b5894de09af2aad35e64827e8475c07b003557cafc1ebba6a40' },
  x64: { file: 'ptts-0.4.0-x86_64-apple-darwin.tar.gz', sha256: '17e67ef6e708b885f9a15172ab76be22cb02cdb8bf6afc9d00efcc06ced670b7' }
} as const
const LINUX_RELEASE = {
  arm64: { file: 'ptts-0.4.0-aarch64-unknown-linux-gnu.tar.gz', sha256: 'd1ae0e30bcab25bf5efc0c308ec01946b43f797b1bd0b0462037fb1789a61ffc' },
  x64: { file: 'ptts-0.4.0-x86_64-unknown-linux-gnu.tar.gz', sha256: '4ad1912856e6d91975fbd51b2f3a4dc774badc00eebe85c51a3908d8b1f5cb0a' }
} as const
interface Narration {
  /** Onde o WAV fica guardado (uma fala de conversa é apagada depois de tocar) */
  file: string
  language: NarrationLanguage
  /** Roda no instante em que a fala começa a tocar */
  onPlay: () => Promise<void>
  done: (error?: Error) => void
}
type Job = { uid: string; text: string; narration?: Narration }
const jobs: Job[] = []
let active: Job | null = null
let child: ChildProcess | null = null
let canceled = false
let installing = false
const managedBinary = () => path.join(app.getPath('userData'), 'voice', process.platform === 'win32' ? 'ptts.exe' : 'ptts')
const voiceBinary = async () => existsSync(managedBinary()) ? managedBinary() : findBinary('ptts')

// ---------- OmniVoice (ajudante nativo) ----------

/** O ajudante `ovseer-voice` existe só em Apple Silicon (empacotado em Resources/native; em desenvolvimento, em dist-native) */
function omniBinary(): string | null {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return null
  const file = app.isPackaged
    ? path.join(process.resourcesPath, 'native', 'ovseer-voice')
    : path.join(app.getAppPath(), 'dist-native', 'darwin', 'ovseer-voice')
  return existsSync(file) ? file : null
}
/** Onde o modelo do OmniVoice e a referência de voz ficam (fora do cache pessoal do Hugging Face) */
const omniModelsDir = () => path.join(app.getPath('userData'), 'voice-models')
/** O ajudante marca o modelo como pronto depois de baixar e desempacotar */
const omniModelReady = () => existsSync(path.join(omniModelsDir(), 'mlx-audio', 'mlx-community_OmniVoice-4bit', '.ovseer-unpacked'))
const referenceWav = () => path.join(omniModelsDir(), 'referencia-isadora.wav')
const referenceTxt = () => path.join(omniModelsDir(), 'referencia-isadora.txt')
const omniReady = () => !!omniBinary() && omniModelReady() && existsSync(referenceWav()) && existsSync(referenceTxt())

/** Roda o ajudante, lendo as linhas JSON de progresso; resolve no "done" e rejeita no "error" */
function runOmni(args: string[], onProgress?: (fraction: number, state: string) => void, cancelable = false): Promise<void> {
  const bin = omniBinary()
  if (!bin) return Promise.reject(new Error('O ajudante de voz não está disponível neste computador.'))
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { windowsHide: true, shell: false })
    if (cancelable) child = proc
    let buffer = '', stderr = '', done = false, failure = ''
    let state = 'loading'
    proc.stdout?.on('data', (data: Buffer) => {
      buffer += data.toString('utf8')
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        let m: { type?: string; state?: string; fraction?: number; detail?: string; code?: string }
        try { m = JSON.parse(line) } catch { continue }
        if (m.type === 'status' && m.state) { state = m.state; onProgress?.(0, state) }
        else if (m.type === 'progress' && typeof m.fraction === 'number') onProgress?.(m.fraction, state)
        else if (m.type === 'done') done = true
        else if (m.type === 'error') failure = `${m.code ?? 'erro'}: ${m.detail ?? ''}`
      }
    })
    proc.stderr?.on('data', (data: Buffer) => { stderr = (stderr + data.toString('utf8')).slice(-2000) })
    proc.on('error', reject)
    proc.on('close', (code) => {
      if (cancelable && child === proc) child = null
      if (cancelable && canceled) return resolve()
      if (done && code === 0) resolve()
      else reject(new Error(failure || stderr.trim().split('\n').filter(Boolean).pop() || `O ajudante de voz terminou com código ${code}.`))
    })
  })
}

/** Fala `text` em `lang` com a voz clonada da referência, gravando o WAV em `wav` */
async function omniSpeak(text: string, lang: string, wav: string) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ovseer-omni-'))
  try {
    const jobs = path.join(dir, 'jobs.json')
    writeFileSync(jobs, JSON.stringify([{ id: 'fala', text, output: wav, maxDurationS: null }]))
    await runOmni(['synthesize', '--models', omniModelsDir(), '--reference', referenceWav(), '--reference-text', referenceTxt(), '--language', lang, '--jobs', jobs], undefined, true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

/**
 * Deixa o OmniVoice pronto: baixa o modelo (uma vez, ~1,1 GB) e gera a referência de voz com a Isadora (que
 * precisa estar instalada: é a voz em português). Só é chamado depois de o usuário aceitar o download.
 */
async function installOmni(token?: string) {
  if (!omniBinary()) throw new Error('O ajudante de voz não está disponível neste computador.')
  if (!localModel(PT.repo) || !localVoice(PT.voice)) {
    broadcast('voice:progress', 'Preparando a voz em português, que serve de referência…')
    await installVoice(token, 'pt')
  }
  mkdirSync(omniModelsDir(), { recursive: true })
  if (!existsSync(referenceWav()) || !existsSync(referenceTxt())) {
    broadcast('voice:progress', 'Gravando a referência de voz…')
    const bin = await voiceBinary()
    const model = localModel(PT.repo), voice = localVoice(PT.voice)
    if (!bin || !model || !voice) throw new Error('A voz em português não está instalada.')
    const staged = `${referenceWav()}.tmp.wav`
    await command(bin, ['--model', model, '--voice', voice, '--lang', 'pt', '--quant', 'q8', '--device', 'cpu', '--output', staged, REFERENCE_PHRASE], { ...process.env, HF_HUB_OFFLINE: '1', HF_TOKEN: '' })
    writeFileSync(referenceTxt(), REFERENCE_PHRASE)
    renameSync(staged, referenceWav())
  }
  if (!omniModelReady()) {
    let last = -1
    await runOmni(['prepare', '--models', omniModelsDir()], (fraction, state) => {
      const pct = Math.round(fraction * 100)
      if (pct === last) return
      last = pct
      broadcast('voice:progress', state === 'unpacking' ? `Preparando o modelo de voz… ${pct}%` : `Baixando o modelo de voz (cerca de ${OMNIVOICE_SIZE_MB} MB)… ${pct}%`)
    })
  }
  if (!omniReady()) throw new Error('O modelo de voz terminou de baixar, mas não ficou pronto.')
  broadcast('voice:progress', 'Voz pronta.')
}

function broadcast(channel: string, value: unknown) {
  for (const wc of webContents.getAllWebContents()) if (!wc.isDestroyed()) wc.send(channel, value)
}

/** Resolve apenas arquivos já baixados: nenhuma resposta em voz faz acesso à rede. */
function cacheRoot(): string {
  return process.env.HF_HUB_CACHE || path.join(process.env.HF_HOME || path.join(os.homedir(), '.cache', 'huggingface'), 'hub')
}

function snapshots(repo: string): string[] {
  const dir = path.join(cacheRoot(), `models--gradium--${repo}`, 'snapshots')
  try { return readdirSync(dir).map((name) => path.join(dir, name)) } catch { return [] }
}

function localModel(repo = PT.repo): string | null {
  return snapshots(repo).find((p) =>
    ['config.json', 'tokenizer.json', 'model.q8.gguf'].every((name) => existsSync(path.join(p, name)))) ?? null
}

function localVoice(name = PT.voice): string | null {
  for (const dir of snapshots('phonon-voices')) {
    try {
      const lines = readFileSync(path.join(dir, 'voices.jsonl'), 'utf8').split('\n')
      const row = lines.map((line) => { try { return JSON.parse(line) as { name?: string; filename?: string } } catch { return null } })
        .find((entry) => entry?.name === name)
      if (row?.filename) {
        const file = path.resolve(dir, row.filename)
        if (file.startsWith(dir + path.sep) && existsSync(file)) return file
      }
    } catch { /* catálogo ainda não foi baixado */ }
  }
  return null
}

let serverToken: { at: number; available: boolean } | null = null
/**
 * O servidor do Ovseer libera o download dos modelos para esta conta? Guarda só a resposta, por alguns minutos: o
 * token em si é pedido de novo na hora de baixar e não fica guardado.
 */
async function serverTokenAvailable(): Promise<boolean> {
  if (!serverToken || Date.now() - serverToken.at > 5 * 60_000) serverToken = { at: Date.now(), available: !!(await voiceDownloadToken()) }
  return serverToken.available
}

export async function voiceStatus(): Promise<VoiceStatus> {
  const binary = await voiceBinary()
  const modelReady = !!localModel()
  const voiceReady = !!localVoice()
  const supported = (process.platform === 'darwin' || process.platform === 'linux') && (process.arch === 'arm64' || process.arch === 'x64')
  return {
    // só interessa enquanto falta baixar o modelo
    serverToken: modelReady ? false : await serverTokenAvailable(),
    platform: process.platform, arch: process.arch,
    supported,
    installed: !!binary, modelReady, voiceReady, ready: supported && !!binary && modelReady && voiceReady,
    installing
  }
}

/** Arquivos e hashes da fórmula oficial gradium-ai/tap/ptts v0.4.0. */
async function installRelease(platform: 'darwin' | 'linux'): Promise<void> {
  if (process.arch !== 'arm64' && process.arch !== 'x64') throw new Error('Arquitetura não suportada pelo Phonon.')
  const release = platform === 'darwin' ? MAC_RELEASE[process.arch] : LINUX_RELEASE[process.arch]
  const url = `https://github.com/gradium-ai/xn-ptts/releases/download/v0.4.0/${release.file}`
  const response = await fetch(url, { signal: AbortSignal.timeout(10 * 60_000) })
  if (!response.ok) throw new Error(`Não foi possível baixar o Phonon (${response.status}).`)
  const data = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(data).digest('hex') !== release.sha256) throw new Error('O arquivo do Phonon não passou na verificação SHA-256.')
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ovseer-voice-install-'))
  try {
    const archive = path.join(dir, release.file)
    writeFileSync(archive, data)
    await command('/bin/tar', ['-xzf', archive, '-C', dir, 'ptts'])
    const target = managedBinary()
    mkdirSync(path.dirname(target), { recursive: true })
    copyFileSync(path.join(dir, 'ptts'), target)
    chmodSync(target, 0o755)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

function command(bin: string, args: string[], env: NodeJS.ProcessEnv = process.env, timeoutMs = 10 * 60_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { env, windowsHide: true, shell: false })
    let error = ''
    const timer = setTimeout(() => { proc.kill(); reject(new Error('A operação de voz demorou demais.')) }, timeoutMs)
    proc.stderr?.on('data', (data: Buffer) => { error = (error + data.toString('utf8')).slice(-3000) })
    proc.on('error', (e) => { clearTimeout(timer); reject(e) })
    proc.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(error.trim().split('\n').filter(Boolean).pop() || `O comando terminou com código ${code}.`))
    })
  })
}

/** Instala o Phonon, se faltar, e baixa o modelo e a voz de `language` (padrão: a voz das conversas, em português) */
export async function installVoice(token?: string, language: NarrationLanguage = 'pt'): Promise<VoiceStatus> {
  const spec = SPECS[language]
  if (spec.engine === 'omnivoice') {
    if (!omniBinary()) throw new Error(`A voz em ${NARRATION_LANGUAGE_NAMES[language]} é do macOS neste computador: adicione-a nos Ajustes do Sistema.`)
    if (installing) throw new Error('A instalação de voz já está em andamento.')
    installing = true
    try { await installOmni(token) } finally { installing = false }
    return voiceStatus()
  }
  if (spec.engine !== 'phonon') throw new Error(`A voz em ${NARRATION_LANGUAGE_NAMES[language]} é do macOS: adicione-a nos Ajustes do Sistema.`)
  if (!(await voiceStatus()).supported) throw new Error('Voz local indisponível neste sistema.')
  if (installing) throw new Error('A instalação de voz já está em andamento.')
  installing = true
  try {
    let bin = await voiceBinary()
    if (!bin) {
      broadcast('voice:progress', 'Instalando o Phonon…')
      if (process.platform === 'darwin') {
        const brew = await findBinary('brew')
        if (brew) {
          try { await command(brew, ['install', 'gradium-ai/tap/ptts']) }
          catch {
            broadcast('voice:progress', 'Instalando pelo pacote oficial do Phonon…')
            await installRelease('darwin')
          }
        } else await installRelease('darwin')
      } else if (process.platform === 'linux') {
        await installRelease('linux')
      } else {
        throw new Error('Instalador oficial não configurado para este sistema.')
      }
      forgetBinary('ptts')
      bin = await voiceBinary()
      if (!bin) throw new Error('O Phonon foi instalado, mas o executável ptts não foi encontrado.')
    }
    if (!localModel(spec.repo) || !localVoice(spec.voice)) {
      broadcast('voice:progress', `Baixando o modelo e a voz ${spec.voice}…`)
      const dir = mkdtempSync(path.join(os.tmpdir(), 'ovseer-voice-'))
      // O token digitado vale primeiro; sem ele, e para um modelo de acesso restrito, o do servidor do Ovseer,
      // pela conta conectada. Nenhum dos dois é salvo: só vai no ambiente deste download.
      const secret = token?.trim() || (spec.gated && !process.env.HF_TOKEN ? await voiceDownloadToken() : null) || ''
      try {
        try {
          await command(bin, ['--model', `hf://gradium/${spec.repo}`, '--voice', spec.voice, '--lang', spec.lang, '--quant', 'q8', '--device', 'cpu', '--output', path.join(dir, 'test.wav'), spec.phrase],
            { ...process.env, ...(secret ? { HF_TOKEN: secret } : {}) }, 30 * 60_000)
        } catch (e) {
          const message = (e as Error).message
          throw new Error(secret ? message.replaceAll(secret, '[token oculto]') : message)
        }
      } finally { rmSync(dir, { recursive: true, force: true }) }
    }
    const status = await voiceStatus()
    if (!localModel(spec.repo) || !localVoice(spec.voice)) throw new Error(`O Phonon terminou, mas o modelo ou a voz ${spec.voice} não apareceram no cache local.`)
    broadcast('voice:progress', 'Voz local pronta.')
    return status
  } finally {
    installing = false
  }
}

function runCancelable(bin: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { env, windowsHide: true, shell: false })
    child = proc
    let error = ''
    proc.stderr?.on('data', (data: Buffer) => { error = (error + data.toString('utf8')).slice(-2000) })
    proc.on('error', reject)
    proc.on('close', (code) => {
      if (child === proc) child = null
      if (canceled) resolve()
      else if (code === 0) resolve()
      else reject(new Error(error.trim().split('\n').filter(Boolean).pop() || 'Não foi possível reproduzir a voz.'))
    })
  })
}

async function play(file: string) {
  if (process.platform === 'darwin') return runCancelable('/usr/bin/afplay', [file], process.env)
  const player = await findBinary('paplay') || await findBinary('aplay')
  if (!player) throw new Error('Reprodutor WAV não encontrado (paplay ou aplay).')
  return runCancelable(player, [file], process.env)
}

async function drain() {
  if (active || !jobs.length) return
  while (jobs.length) {
    active = jobs.shift()!
    canceled = false
    const job = active
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ovseer-voice-'))
    let failure: Error | undefined
    try {
      const wav = job.narration?.file ?? path.join(dir, 'speech.wav')
      const requested = SPECS[job.narration?.language ?? 'pt']
      // OmniVoice pronto: fala com a voz clonada; senão, a voz do macOS do idioma
      const spec = requested.engine === 'omnivoice' ? (omniReady() ? requested : requested.fallback) : requested
      if (spec.engine === 'omnivoice') {
        if (canceled) continue
        broadcast('voice:phase', { uid: job.uid, phase: 'generating' })
        await omniSpeak(job.text, spec.lang, wav)
      } else if (spec.engine === 'system') {
        const voice = await systemVoice(spec)
        if (!voice) throw new Error('A voz deste idioma não está instalada no macOS.')
        if (canceled) continue
        broadcast('voice:phase', { uid: job.uid, phase: 'generating' })
        // o texto vai por arquivo: como argumento, um que começasse com hífen seria lido como opção
        const textFile = path.join(dir, 'fala.txt')
        writeFileSync(textFile, job.text)
        await runCancelable('/usr/bin/say', ['-v', voice, '-o', wav, '--file-format=WAVE', '--data-format=LEI16@24000', '-f', textFile], process.env)
      } else {
        const bin = await voiceBinary()
        const model = localModel(spec.repo)
        const voice = localVoice(spec.voice)
        if (!bin || !model || !voice) throw new Error('Instale a voz local antes de ativar a conversa.')
        if (canceled) continue
        broadcast('voice:phase', { uid: job.uid, phase: 'generating' })
        await runCancelable(bin, ['--model', model, '--voice', voice, '--lang', spec.lang, '--quant', 'q8', '--device', 'cpu', '--output', wav, job.text],
          { ...process.env, HF_HUB_OFFLINE: '1', HF_TOKEN: '' })
      }
      if (!canceled && existsSync(wav)) {
        await job.narration?.onPlay()
        broadcast('voice:phase', { uid: job.uid, phase: 'playing' })
        await play(wav)
      }
    } catch (e) {
      failure = e as Error
      if (!canceled && !job.narration) broadcast('voice:error', { uid: job.uid, message: failure.message })
    } finally {
      rmSync(dir, { recursive: true, force: true })
      active = null
      job.narration?.done(canceled ? new Error('A narração foi interrompida.') : failure)
      broadcast('voice:phase', { uid: job.uid, phase: 'idle' })
      broadcast('voice:queue', { uid: job.uid, pending: jobs.filter((x) => x.uid === job.uid).length })
    }
  }
}

export function speak(uid: string, text: string) {
  if (process.platform !== 'darwin' && process.platform !== 'linux') throw new Error('Voz local desativada neste sistema.')
  const trimmed = text.trim().slice(0, MAX_TEXT)
  if (!trimmed || !uid) return
  if (jobs.length >= 100) throw new Error('A fila de voz está cheia.')
  jobs.push({ uid, text: trimmed })
  broadcast('voice:queue', { uid, pending: jobs.filter((x) => x.uid === uid).length + (active?.uid === uid ? 1 : 0) })
  void drain()
}

/**
 * Fala `text` em voz alta, na mesma fila e com a mesma voz da conversa por voz, e guarda o WAV em `file`. Resolve
 * quando a fala termina de tocar; `onPlay` roda no instante em que ela começa (é ali que a gravação marca o tempo).
 */
export function narrate(text: string, file: string, onPlay: () => Promise<void>, language: NarrationLanguage = 'pt'): Promise<void> {
  if (process.platform !== 'darwin' && process.platform !== 'linux') return Promise.reject(new Error('Voz local desativada neste sistema.'))
  const trimmed = text.trim()
  if (!trimmed) return Promise.reject(new Error('Informe o texto da narração.'))
  if (trimmed.length > MAX_TEXT) return Promise.reject(new Error(`Cada fala pode ter até ${MAX_TEXT} caracteres; divida o texto em falas menores.`))
  if (jobs.length >= 100) return Promise.reject(new Error('A fila de voz está cheia.'))
  return new Promise((resolve, reject) => {
    jobs.push({ uid: NARRATION_UID, text: trimmed, narration: { file, language, onPlay, done: (e) => (e ? reject(e) : resolve()) } })
    void drain()
  })
}

export const cancelNarration = () => cancelVoice(NARRATION_UID)

let systemVoices: { at: number; listing: string } | null = null
/** A voz do macOS para o idioma, pela lista do `say` (guardada por meio minuto: muda só quando o usuário instala uma) */
async function systemVoice(spec: SystemSpec): Promise<string | null> {
  if (process.platform !== 'darwin') return null
  if (!systemVoices || Date.now() - systemVoices.at > 30_000) {
    const listing = await new Promise<string>((resolve) => {
      const proc = spawn('/usr/bin/say', ['-v', '?'], { shell: false })
      let out = ''
      proc.stdout?.on('data', (data: Buffer) => { out += data.toString('utf8') })
      proc.on('error', () => resolve(''))
      proc.on('close', () => resolve(out))
    })
    systemVoices = { at: Date.now(), listing }
  }
  return systemVoiceFor(systemVoices.listing, spec.locale, spec.preferred)
}

/** A voz de um idioma neste computador: pronta ou o que falta para narrar nele */
export async function narrationVoice(language: NarrationLanguage): Promise<NarrationVoice> {
  const spec = SPECS[language]
  const name = NARRATION_LANGUAGE_NAMES[language]
  if (spec.engine === 'omnivoice' && omniBinary()) {
    const ready = omniReady()
    // o download inclui, se faltar, a voz em português (a referência); o token vale para ela
    const needsToken = !ready && !localModel(PT.repo) && !(await serverTokenAvailable())
    return { language, name, voice: `${PT.voice} (clonada)`, ready, missing: ready ? null : 'download', needsToken, modelUrl: OMNIVOICE_URL, sizeMb: OMNIVOICE_SIZE_MB, license: 'OmniVoice (k2-fsa); confira a licença na página do modelo' }
  }
  if (spec.engine === 'omnivoice' || spec.engine === 'system') {
    const voice = await systemVoice(spec.engine === 'omnivoice' ? spec.fallback : spec)
    return { language, name, voice, ready: !!voice, missing: voice ? null : 'system', needsToken: false, modelUrl: null, sizeMb: null, license: null }
  }
  const ready = !!(await voiceBinary()) && !!localModel(spec.repo) && !!localVoice(spec.voice)
  return {
    // com o token do servidor do Ovseer, o usuário não digita nada
    language, name, voice: spec.voice, ready, missing: ready ? null : 'download', needsToken: spec.gated && !ready && !(await serverTokenAvailable()),
    modelUrl: `https://huggingface.co/gradium/${spec.repo}`, sizeMb: spec.sizeMb, license: spec.license
  }
}
export const narrationVoices = (): Promise<NarrationVoice[]> => Promise.all(NARRATION_LANGUAGES.map(narrationVoice))

/** Baixa a voz de um idioma. Só é chamado pela tela, depois de o usuário aceitar o download. */
export async function installNarrationVoice(language: NarrationLanguage, token?: string): Promise<NarrationVoice> {
  await installVoice(token, language)
  return narrationVoice(language)
}

export function cancelVoice(uid: string) {
  for (let i = jobs.length - 1; i >= 0; i--) {
    if (jobs[i].uid !== uid) continue
    jobs.splice(i, 1)[0].narration?.done(new Error('A narração foi interrompida.'))
  }
  if (active?.uid === uid) {
    canceled = true
    child?.kill()
  }
  broadcast('voice:phase', { uid, phase: 'idle' })
  broadcast('voice:queue', { uid, pending: 0 })
}

export function shutdownVoice() {
  jobs.splice(0)
  canceled = true
  child?.kill()
}

export function testVoice() { speak('__test__', PHRASE) }
