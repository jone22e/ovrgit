/**
 * Gravação de tela: tipos compartilhados e as regras puras do zoom automático e da exportação. As constantes e a
 * lógica vêm do ScreenRx (autoZoom, zoomConfig, exportConfig, exportPlan), para o vídeo sair igual ao de lá.
 */

// ---------- fontes e sessão ----------

export type RecordingSource = { kind: 'display'; displayId: number } | { kind: 'window'; windowId: number }

export interface RecordingDisplay {
  displayId: number
  name: string
  isMain: boolean
  widthPx: number
  heightPx: number
  /** O que distingue um monitor do outro: tamanho em pontos e se é o principal ou onde fica ao lado dele */
  detail: string
  /** Miniatura (data URL JPEG) do que está na tela agora; null quando não foi pedida ou não deu para capturar */
  thumbnail: string | null
}

export interface RecordingWindow {
  windowId: number
  title: string
  appName: string
  widthPx: number
  heightPx: number
  thumbnail: string | null
}

export interface RecordingMicrophone {
  id: string
  name: string
  isDefault: boolean
}

export interface RecordingSources {
  displays: RecordingDisplay[]
  windows: RecordingWindow[]
  microphones: RecordingMicrophone[]
}

/** Onde um monitor fica na mesa, em pontos, com y crescendo para baixo (como organizado nos Ajustes do Sistema) */
export interface ArrangedDisplay {
  displayId: number
  bounds: { x: number; y: number; width: number; height: number }
}

/**
 * Onde um monitor fica em relação ao principal ("acima da principal"), ou null para o próprio principal e para um
 * cuja posição não se conhece. Dois monitores do mesmo modelo têm o mesmo nome e tamanho: isto, e a miniatura,
 * são o que os distingue. (Regra do ScreenRx, sourceMenu.ts.)
 */
export function displayPlacement(displayId: number, mainDisplayId: number | null, arrangement: readonly ArrangedDisplay[]): string | null {
  const own = arrangement.find((entry) => entry.displayId === displayId)?.bounds
  const main = arrangement.find((entry) => entry.displayId === mainDisplayId)?.bounds
  if (!own || !main || displayId === mainDisplayId) return null
  const dx = own.x + own.width / 2 - (main.x + main.width / 2)
  const dy = own.y + own.height / 2 - (main.y + main.height / 2)
  // o sentido em que os dois estão mais afastados, medido nos tamanhos deles
  const sideways = Math.abs(dx) / ((own.width + main.width) / 2)
  const upright = Math.abs(dy) / ((own.height + main.height) / 2)
  if (sideways === 0 && upright === 0) return null
  if (upright > sideways) return dy < 0 ? 'acima da principal' : 'abaixo da principal'
  return dx < 0 ? 'à esquerda da principal' : 'à direita da principal'
}

/** "1512 × 982 · principal": o tamanho em pontos (a resolução escolhida nos Ajustes) e o lugar do monitor */
export function displayDetail(display: { widthPx: number; heightPx: number; scaleFactor: number; isMain: boolean }, placement: string | null = null): string {
  const scale = display.scaleFactor > 0 ? display.scaleFactor : 1
  const parts = [`${Math.round(display.widthPx / scale)} × ${Math.round(display.heightPx / scale)}`]
  if (display.isMain) parts.push('principal')
  else if (placement) parts.push(placement)
  return parts.join(' · ')
}

export interface RecordingStartOptions {
  /** Sem fonte: a tela principal */
  source?: RecordingSource
  microphone?: boolean
  /** Qual microfone (id da lista de fontes); sem isso, o padrão do sistema */
  microphoneId?: string | null
  systemAudio?: boolean
  /** Idioma em que o agente vai narrar; quando informado, a voz dele precisa estar pronta antes de a gravação começar */
  language?: NarrationLanguage
}

// ---------- idioma da narração ----------

export const NARRATION_LANGUAGES = ['pt', 'en', 'es', 'zh'] as const
export type NarrationLanguage = (typeof NARRATION_LANGUAGES)[number]
export const NARRATION_LANGUAGE_NAMES: Record<NarrationLanguage, string> = { pt: 'português', en: 'inglês', es: 'espanhol', zh: 'chinês' }
export const isNarrationLanguage = (value: unknown): value is NarrationLanguage => (NARRATION_LANGUAGES as readonly unknown[]).includes(value)

/** A voz de um idioma neste computador: se já dá para narrar com ela e, se não, o que falta */
export interface NarrationVoice {
  language: NarrationLanguage
  /** Nome do idioma, em português */
  name: string
  /** Nome da voz usada (null: voz do macOS ainda não instalada) */
  voice: string | null
  ready: boolean
  /**
   * O que falta: 'download' é um modelo que o Ovseer baixa, só com o aceite do usuário; 'system' é uma voz do
   * próprio macOS, que o usuário adiciona nos Ajustes do Sistema.
   */
  missing: null | 'download' | 'system'
  /** O usuário precisa informar um token do Hugging Face: o modelo é de acesso restrito e o servidor do Ovseer não o libera para esta conta */
  needsToken: boolean
  /** Página do modelo a baixar */
  modelUrl: string | null
  sizeMb: number | null
  license: string | null
}

/**
 * A voz do macOS para um idioma, na saída de `say -v ?` (linhas "Nome  zh_CN  # frase"): a preferida quando
 * está instalada, senão a primeira daquele idioma; null quando não há nenhuma.
 */
export function systemVoiceFor(listing: string, locale: string, preferred: string): string | null {
  const names = listing.split('\n').flatMap((line) => {
    const match = /^(.+?)\s+([a-z]{2}_[A-Z]{2})\s+#/.exec(line)
    return match && match[2] === locale ? [match[1].trim()] : []
  })
  return names.includes(preferred) ? preferred : names[0] ?? null
}

export function validRecordingSource(value: unknown): value is RecordingSource {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  const id = v.kind === 'display' ? v.displayId : v.kind === 'window' ? v.windowId : undefined
  return typeof id === 'number' && Number.isInteger(id) && id >= 0
}

/** Um trecho falado pelo agente durante a gravação: o WAV fica na pasta da sessão e entra no vídeo ao exportar */
export interface RecordingNarration {
  file: string
  /** Onde a fala começou, em tempo da gravação */
  startMs: number
  durationMs: number
  text: string
}

/** Uma gravação pronta (session.json na pasta dela) */
export interface RecordingSession {
  id: string
  createdAt: string
  /** O que foi gravado: a tela ou "App — janela" */
  label: string
  durationMs: number
  widthPx: number
  heightPx: number
  sizeBytes: number
  microphone: boolean
  systemAudio: boolean
  narration: RecordingNarration[]
  /** Cliques registrados dentro da área gravada: é deles que sai o zoom automático */
  clicks: number
}

/** Uma gravação terminou. `by`: quem parou; `notice`: aviso quando foi o macOS que encerrou a captura */
export interface RecordingFinished {
  session: RecordingSession
  by: 'user' | 'agent'
  notice?: string
}

export type RecordingStatus = 'idle' | 'starting' | 'recording' | 'paused' | 'stopping'

export interface RecordingState {
  status: RecordingStatus
  /** Tempo de gravação no instante `at` (relógio do computador, ms); gravando, o tempo segue correndo a partir dali */
  elapsedMs: number
  at: number
  label: string | null
  /** Quem começou: o usuário pela tela ou um agente pela API */
  by: 'user' | 'agent' | null
  exporting: { id: string; fraction: number } | null
}

export const IDLE_RECORDING: RecordingState = { status: 'idle', elapsedMs: 0, at: 0, label: null, by: null, exporting: null }

/** Tempo de gravação agora, a partir do último estado recebido */
export function recordingElapsedMs(state: RecordingState, now: number): number {
  return state.status === 'recording' ? state.elapsedMs + Math.max(0, now - state.at) : state.elapsedMs
}

/** 1 572 864 → "1,5 MB" */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2).replace('.', ',')} GB`
}

/** 75 000 ms → "1:15" */
export function clockLabel(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = String(seconds % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

// ---------- telemetria e zoom automático ----------

export interface InteractionEvent {
  timeMs: number
  type: string
  x: number
  y: number
}

/** Um zoom: intervalo em tempo da gravação, foco normalizado (0…1) e escala */
export interface ZoomRegion {
  startMs: number
  endMs: number
  x: number
  y: number
  scale: number
}

export const AUTO_ZOOM = {
  /** Cliques mais próximos no tempo que isto dividem o mesmo zoom… */
  clickClusterMergeGapMs: 2500,
  /** …a não ser que estejam longe na tela (distância normalizada): aí começa outro zoom, com foco próprio */
  clickClusterMaxDistance: 0.3,
  /** Antecedência, para o zoom já ter chegado quando o clique acontece */
  paddingBeforeMs: 500,
  /** Permanência depois do último clique, para dar tempo de ver o resultado */
  paddingAfterMs: 1000,
  scale: 1.6,
  /** Mais curto que isto, um zoom é só transição */
  minDurationMs: 600
} as const

const ZOOM_TRIGGERS = new Set(['click', 'doubleClick', 'rightClick'])

/** Só os cliques que geram zoom: completos e dentro da área gravada */
export function zoomClicks(interactions: readonly InteractionEvent[], durationMs: number): InteractionEvent[] {
  return interactions
    .filter((e) => ZOOM_TRIGGERS.has(e.type) && e.x >= 0 && e.x <= 1 && e.y >= 0 && e.y <= 1)
    .filter((e) => e.timeMs >= 0 && e.timeMs <= durationMs)
    .sort((a, b) => a.timeMs - b.timeMs)
}

/**
 * Transforma os cliques gravados em zooms: cliques próximos no tempo e no espaço dividem um zoom centrado entre
 * eles, com folga para a câmera chegar antes do primeiro e ficar um pouco depois do último.
 */
export function autoZooms(interactions: readonly InteractionEvent[], durationMs: number): ZoomRegion[] {
  const clusters: { firstMs: number; lastMs: number; sumX: number; sumY: number; count: number }[] = []
  for (const click of zoomClicks(interactions, durationMs)) {
    const current = clusters.at(-1)
    if (current) {
      const closeInTime = click.timeMs - current.lastMs <= AUTO_ZOOM.clickClusterMergeGapMs
      const distance = Math.hypot(click.x - current.sumX / current.count, click.y - current.sumY / current.count)
      if (closeInTime && distance <= AUTO_ZOOM.clickClusterMaxDistance) {
        current.lastMs = click.timeMs
        current.sumX += click.x
        current.sumY += click.y
        current.count += 1
        continue
      }
    }
    clusters.push({ firstMs: click.timeMs, lastMs: click.timeMs, sumX: click.x, sumY: click.y, count: 1 })
  }
  const zooms: ZoomRegion[] = []
  for (const cluster of clusters) {
    let startMs = Math.max(0, cluster.firstMs - AUTO_ZOOM.paddingBeforeMs)
    const endMs = Math.min(durationMs, cluster.lastMs + AUTO_ZOOM.paddingAfterMs)
    // as folgas de zooms vizinhos podem se encontrar: o anterior cede, e a câmera desliza de um foco ao outro
    const previous = zooms.at(-1)
    if (previous && startMs < previous.endMs) {
      startMs = Math.max(startMs, previous.startMs + AUTO_ZOOM.minDurationMs)
      previous.endMs = startMs
    }
    if (endMs - startMs < AUTO_ZOOM.minDurationMs) continue
    zooms.push({ startMs, endMs, x: cluster.sumX / cluster.count, y: cluster.sumY / cluster.count, scale: AUTO_ZOOM.scale })
  }
  return zooms
}

// ---------- exportação ----------

export const EXPORT_COMPRESSION_LEVELS = [0, 1, 2, 3, 4] as const
export type ExportCompression = (typeof EXPORT_COMPRESSION_LEVELS)[number]

export const EXPORT_CONFIG = {
  /** Lado maior da saída; gravações menores nunca são ampliadas */
  maxSidePx: 2560,
  fps: 30,
  bitsPerPixelPerFrame: 0.14,
  minVideoBitrate: 4_000_000,
  maxVideoBitrate: 40_000_000,
  /**
   * Os níveis de compactação: codec, fração da taxa cheia do H.264 e taxa do áudio. O HEVC mantém a nitidez com
   * cerca de metade dos bits; gravações de tela, quase paradas, continuam nítidas bem abaixo disso.
   */
  compressionLevels: [
    { codec: 'h264', bitrateShare: 1, audioBitrate: 192_000 },
    { codec: 'h264', bitrateShare: 0.72, audioBitrate: 160_000 },
    { codec: 'hevc', bitrateShare: 0.55, audioBitrate: 128_000 },
    { codec: 'hevc', bitrateShare: 0.4, audioBitrate: 128_000 },
    { codec: 'hevc', bitrateShare: 0.3, audioBitrate: 96_000 }
  ] as ReadonlyArray<{ codec: 'h264' | 'hevc'; bitrateShare: number; audioBitrate: number }>,
  /** Velocidades do arquivo exportado */
  speeds: [0.5, 1, 1.25, 1.5, 2, 3]
} as const

/** Cada nível de compactação, nas palavras do usuário */
export const COMPRESSION_LABELS: Record<ExportCompression, { label: string; hint: string }> = {
  0: { label: 'Nenhuma', hint: 'H.264 na taxa cheia. O maior arquivo; abre em qualquer lugar.' },
  1: { label: 'Leve', hint: 'H.264 com menos bits: cerca de 25% menor, sem diferença visível. Abre em qualquer lugar.' },
  2: { label: 'Média', hint: 'HEVC (H.265): cerca de 45% menor com a mesma nitidez. Abre no Mac, no iPhone, no Windows 10+ e nas redes sociais.' },
  3: { label: 'Alta', hint: 'HEVC com menos bits: cerca de 60% menor. Gravações de tela, quase paradas, continuam nítidas.' },
  4: { label: 'Máxima', hint: 'HEVC no mínimo que mantém a imagem nítida: cerca de 70% menor. Movimento rápido pode perder detalhe.' }
}

export interface RecordingExportOptions {
  compression: ExportCompression
  speed: number
  /** Zoom automático nos cliques */
  zoom: boolean
}

export const DEFAULT_EXPORT_OPTIONS: RecordingExportOptions = { compression: 2, speed: 1, zoom: true }

/** Lê opções vindas de fora (API do agente, preferências salvas); o que faltar ou vier inválido cai no padrão */
export function parseExportOptions(value: unknown): RecordingExportOptions {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  return {
    compression: (EXPORT_COMPRESSION_LEVELS as readonly unknown[]).includes(v.compression) ? (v.compression as ExportCompression) : DEFAULT_EXPORT_OPTIONS.compression,
    speed: (EXPORT_CONFIG.speeds as readonly unknown[]).includes(v.speed) ? (v.speed as number) : DEFAULT_EXPORT_OPTIONS.speed,
    zoom: typeof v.zoom === 'boolean' ? v.zoom : DEFAULT_EXPORT_OPTIONS.zoom
  }
}

/** O formato do arquivo que uma exportação vai produzir */
export interface ExportPlan {
  width: number
  height: number
  fps: number
  codec: 'h264' | 'hevc'
  videoBitrate: number
  audioBitrate: number
  speed: number
  outputDurationMs: number
}

export function exportPlan(source: { width: number; height: number }, durationMs: number, options: RecordingExportOptions): ExportPlan {
  // dimensões pares (exigência do 4:2:0), com o lado maior dentro do limite, sem ampliar
  const scale = Math.min(1, EXPORT_CONFIG.maxSidePx / Math.max(source.width, source.height))
  const even = (value: number): number => Math.max(2, Math.round(value / 2) * 2)
  const width = even(source.width * scale)
  const height = even(source.height * scale)
  const level = EXPORT_CONFIG.compressionLevels[options.compression] ?? EXPORT_CONFIG.compressionLevels[0]!
  const share = level.bitrateShare
  const bitrate = width * height * EXPORT_CONFIG.fps * EXPORT_CONFIG.bitsPerPixelPerFrame * share
  return {
    width,
    height,
    fps: EXPORT_CONFIG.fps,
    codec: level.codec,
    audioBitrate: level.audioBitrate,
    speed: options.speed,
    outputDurationMs: durationMs / options.speed,
    videoBitrate: Math.round(Math.min(Math.max(bitrate, EXPORT_CONFIG.minVideoBitrate * share), EXPORT_CONFIG.maxVideoBitrate * share))
  }
}

/** Mais ou menos quantos bytes o arquivo terá: as taxas vezes a duração, mais o contêiner */
export function estimatedFileBytes(plan: ExportPlan, withAudio: boolean): number {
  const seconds = plan.outputDurationMs / 1000
  return Math.round(((plan.videoBitrate + (withAudio ? plan.audioBitrate : 0)) / 8) * seconds * 1.02)
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** "Tela Retina 2026-12-01 14.32 1,5x.mp4": o que foi gravado, quando, e a velocidade quando não é a normal */
export function exportFileName(label: string, createdAt: string, speed: number): string {
  const d = new Date(createdAt)
  const when = Number.isNaN(d.getTime()) ? '' : ` ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`
  const name = label.replace(/[/\\:*?"<>|\0]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Gravação'
  return `${name}${when}${speed === 1 ? '' : ` ${String(speed).replace('.', ',')}x`}.mp4`
}

/** Duração de um WAV PCM (o que a voz local gera) lida do cabeçalho; 0 quando não dá para saber */
export function wavDurationMs(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (offset: number): string => String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!)
  if (bytes.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return 0
  let byteRate = 0
  for (let offset = 12; offset + 8 <= bytes.byteLength; ) {
    const size = view.getUint32(offset + 4, true)
    if (tag(offset) === 'fmt ' && offset + 20 <= bytes.byteLength) byteRate = view.getUint32(offset + 16, true)
    // quem gera em fluxo às vezes deixa o tamanho do bloco de dados sem preencher: vale o que há no arquivo
    if (tag(offset) === 'data') {
      const rest = bytes.byteLength - offset - 8
      return byteRate ? ((size > 0 ? Math.min(size, rest) : rest) / byteRate) * 1000 : 0
    }
    offset += 8 + size + (size % 2)
  }
  return 0
}
