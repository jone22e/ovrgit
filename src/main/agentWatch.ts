import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync, watch, type FSWatcher } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AgentContext, AgentEffort, AgentSession, KnownModels, ModelInfo, ProviderUsage, UsageWindow } from '../shared/types'
import type { SubagentUpdate } from '../shared/subagents'
import { CodexSubagentTranscript } from './codexSubagentTranscript'

/**
 * Acompanha agentes de IA pelos registros locais que eles mesmos gravam. Nada sai do computador.
 *
 * - Codex (app do ChatGPT / Codex CLI): ~/.codex/sessions/AAAA/MM/DD/*.jsonl
 *   session_meta (pasta e linha), task_started / task_complete (início, fim, duração, última mensagem).
 * - Claude (app Claude / Claude Code): ~/.claude/projects/<projeto>/<sessão>.jsonl
 *   cada linha traz cwd e gitBranch; pedido do usuário abre a vez, resposta com stop_reason "end_turn" fecha.
 *
 * Cada sessão é um arquivo JSONL; lemos só o que foi acrescentado.
 */

interface Tracked extends AgentSession {
  file: string
  offset: number
  partial: string
  /** Título dado pelo app Claude à conversa */
  customTitle?: string
  codexIdentityRead?: boolean
  /** Vínculo nativo gravado no session_meta dos filhos do Codex. */
  subagent?: { parentId: string; name: string; stopped?: boolean; transcript: CodexSubagentTranscript }
}

const sessionsDir = () => process.env.OVSEER_CODEX_DIR || path.join(os.homedir(), '.codex', 'sessions')
const claudeDir = () => process.env.OVSEER_CLAUDE_DIR || path.join(os.homedir(), '.claude', 'projects')
/** Arquivos muito grandes: na primeira leitura, só o final (o estado atual está lá) */
const TAIL_BYTES = 4 * 1024 * 1024
const STALE_MS = 30 * 60_000
const KEEP_FINISHED_MS = 3 * 60 * 60_000

const tracked = new Map<string, Tracked>()
let watchers: FSWatcher[] = []
let poll: ReturnType<typeof setInterval> | null = null
let startedAt = 0
const debounce = new Map<string, ReturnType<typeof setTimeout>>()
const publishedSubagents = new Map<string, string>()

export interface AgentHandlers {
  onUpdate: (list: AgentSession[]) => void
  onFinished: (s: AgentSession) => void
  /** O Codex informou a janela de contexto de uma sessão (ao vivo) */
  onContext?: (sessionId: string, context: AgentContext) => void
  onSubagent?: (sessionId: string, update: SubagentUpdate) => void
  /**
   * Só as sessões para as quais isto devolve true entram na lista e nos avisos (as conversas abertas pelo
   * próprio app). As demais continuam sendo lidas, porque é delas que vêm o consumo e os modelos do Codex,
   * mas não aparecem. Sem filtro, todas aparecem.
   */
  isOwn?: (sessionId: string) => boolean
}
let handlers: AgentHandlers | null = null

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return ''
  return content
    .map((c) => (c && typeof c === 'object' && 'text' in c ? String((c as { text: unknown }).text ?? '') : ''))
    .join(' ')
    .trim()
}

/** Pedido do usuário sem o que o app injeta (arquivos anexados, imagens, links crus). */
export function cleanRequest(t: string): string {
  const m = /##\s*My request[^\n:]*:\s*([\s\S]*)$/i.exec(t)
  let x = m ? m[1] : t
  if (!m && /^\s*# Files mentioned by the user/i.test(x)) return ''
  x = x
    .replace(/<image\b[\s\S]*?<\/image>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[(https?:\/\/[^\]\s]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return x.slice(0, 500)
}

/** Texto do agente sem marcação de markdown, para caber numa prévia. */
export function plainText(t: string): string {
  return t
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>]+/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// nomes das conversas dados pelo app (os mesmos da barra lateral do ChatGPT/Codex)
let names = { mtime: 0, map: new Map<string, string>() }
function threadName(id: string): string | null {
  const file = path.join(path.dirname(sessionsDir()), 'session_index.jsonl')
  try {
    const st = statSync(file)
    if (st.mtimeMs !== names.mtime) {
      const len = Math.min(st.size, 512 * 1024)
      const buf = Buffer.alloc(len)
      const fd = openSync(file, 'r')
      try {
        readSync(fd, buf, 0, len, st.size - len)
      } finally {
        closeSync(fd)
      }
      const map = new Map<string, string>()
      for (const l of buf.toString('utf8').split('\n')) {
        try {
          const o = JSON.parse(l) as { id?: string; thread_name?: string }
          if (o.id && o.thread_name) map.set(o.id, o.thread_name)
        } catch {
          /* linha cortada no começo do trecho */
        }
      }
      names = { mtime: st.mtimeMs, map }
    }
  } catch {
    return null
  }
  return names.map.get(id) ?? null
}

// modelos que aparecem nas sessões (ids reais que o usuário usa): alimentam o seletor de modelo dos agentes
const seenModels: Record<AgentSession['source'], Map<string, number>> = { codex: new Map(), claude: new Map() }
function sawModel(source: AgentSession['source'], model: unknown, at: number) {
  if (typeof model !== 'string' || !/^[\w.:/-]{2,80}$/.test(model)) return
  const prev = seenModels[source].get(model) ?? 0
  if (at > prev) seenModels[source].set(model, at)
}

// limites de uso da conta ChatGPT: o Codex grava o percentual usado em cada evento de contagem de tokens
interface CodexWindow {
  used_percent?: number
  window_minutes?: number
  resets_at?: number
}
let codexLimits: { at: number; primary: CodexWindow | null; secondary: CodexWindow | null; plan?: string } | null = null
function sawCodexLimits(raw: unknown, at: number) {
  if (!raw || typeof raw !== 'object') return
  const r = raw as { primary?: CodexWindow | null; secondary?: CodexWindow | null; plan_type?: string }
  if (codexLimits && codexLimits.at > at) return
  codexLimits = { at, primary: r.primary ?? null, secondary: r.secondary ?? null, plan: typeof r.plan_type === 'string' ? r.plan_type : undefined }
}

/** Consumo da assinatura ChatGPT visto pelo Codex: janela de 5 horas e semanal (o que houver nos registros). */
export function codexUsage(): ProviderUsage | null {
  if (!codexLimits) return null
  const wins = [codexLimits.primary, codexLimits.secondary].filter((w): w is CodexWindow => !!w && typeof w.used_percent === 'number')
  const pick = (test: (m: number) => boolean): UsageWindow | null => {
    const w = wins.find((x) => test(x.window_minutes ?? 0))
    return w ? { pct: Math.max(0, Math.min(100, w.used_percent!)), resetsAt: w.resets_at ? w.resets_at * 1000 : null } : null
  }
  return {
    fiveHour: pick((m) => m > 0 && m <= 600),
    week: pick((m) => m >= 7 * 24 * 60 - 60),
    plan: codexLimits.plan,
    at: codexLimits.at
  }
}

/** Modelos vistos recentemente em cada CLI, do mais recente para o mais antigo, e o catálogo do Codex. */
export function knownModels(): KnownModels {
  const sorted = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id).slice(0, 12)
  return { claude: sorted(seenModels.claude), codex: sorted(seenModels.codex), agy: [], ollama: [], codexCatalog: codexCatalog(), agyCatalog: agyCache?.list ?? [], ollamaCatalog: [] }
}

// catálogo do Antigravity: `agy models` consulta o serviço, então fica em cache por 1 h
let agyCache: { at: number; list: ModelInfo[] } | null = null
export async function refreshAgyCatalog(findBinary: (name: string) => Promise<string | null>, run: (bin: string, args: string[]) => Promise<string>) {
  if (agyCache && Date.now() - agyCache.at < 3600_000) return agyCache.list
  const bin = await findBinary('agy')
  if (!bin) return []
  try {
    const out = await run(bin, ['models'])
    const list: ModelInfo[] = []
    for (const line of out.split('\n')) {
      const m = /^([\w.-]+)\t(.+)$/.exec(line.trim())
      if (m) list.push({ id: m[1], label: m[2].trim() })
    }
    agyCache = { at: Date.now(), list }
    return list
  } catch {
    return agyCache?.list ?? []
  }
}

const EFFORT_IDS = new Set<AgentEffort>(['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'])

/** Descrições do catálogo do Codex vêm em inglês; as conhecidas ficam em português. */
const CODEX_DESCRIPTIONS: Record<string, string> = {
  'Frontier intelligence for the most demanding work.': 'O mais capaz, para o trabalho mais exigente.',
  'Workhorse model for coding and everyday work.': 'Modelo de trabalho para código e tarefas do dia a dia.',
  'Fast and affordable model for easier tasks.': 'Rápido e econômico, para tarefas mais simples.',
  'Fast and affordable agentic coding model.': 'Rápido e econômico, para código com agentes.',
  'Older coding model for complex work.': 'Geração anterior, para trabalho complexo em código.',
  'Older balanced model for straightforward work.': 'Geração anterior, equilibrado, para trabalho direto.',
  'Older fast and efficient model.': 'Geração anterior, rápido e eficiente.',
  'Legacy coding model.': 'Modelo antigo de código.'
}
const describeCodex = (d: string | undefined) => (d ? CODEX_DESCRIPTIONS[d.trim()] ?? d : undefined)

/** Catálogo de modelos que o Codex baixa e guarda em ~/.codex/models_cache.json (os mesmos do app). */
export function codexCatalog(): ModelInfo[] {
  const file = path.join(path.dirname(sessionsDir()), 'models_cache.json')
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as {
      models?: {
        slug?: string
        display_name?: string
        description?: string
        visibility?: string
        priority?: number
        default_reasoning_level?: string
        supported_reasoning_levels?: { effort?: string }[]
      }[]
    }
    return (raw.models ?? [])
      .filter((m) => m.slug && m.visibility !== 'hide')
      .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99))
      .map((m) => {
        const efforts = (m.supported_reasoning_levels ?? []).map((l) => l.effort).filter((e): e is AgentEffort => EFFORT_IDS.has(e as AgentEffort))
        return {
          id: m.slug!,
          // "GPT-5.6-Sol" → "GPT-5.6 Sol", como no app
          label: (m.display_name ?? m.slug!).replace(/^(GPT-[\d.]+)-/i, '$1 '),
          description: describeCodex(m.description),
          efforts: efforts.length ? efforts : undefined,
          defaultEffort: EFFORT_IDS.has(m.default_reasoning_level as AgentEffort) ? (m.default_reasoning_level as AgentEffort) : undefined
        }
      })
  } catch {
    return []
  }
}

/** Janela de contexto pelo `token_count` do Codex: o último pedido (entrada + saída, que vai junto no próximo) sobre a janela do modelo */
export function codexContext(info: unknown): AgentContext | null {
  const i = info as { last_token_usage?: { input_tokens?: number; output_tokens?: number }; model_context_window?: number } | undefined
  const last = i?.last_token_usage
  const window = Number(i?.model_context_window)
  if (!last || !(window > 0)) return null
  const used = (Number(last.input_tokens) || 0) + (Number(last.output_tokens) || 0)
  return { used, window }
}
/** Janela de contexto de uma sessão do Codex já lida do disco (id da sessão), se houver */
export function sessionContext(id: string): AgentContext | undefined {
  for (const s of tracked.values()) if (s.id === id && s.context) return s.context
  return undefined
}

function finished(s: Tracked, live: boolean) {
  if (s.subagent) return
  if (live && s.completedAt && s.completedAt >= startedAt - 5000 && (handlers?.isOwn?.(s.id) ?? true)) handlers?.onFinished(publicView(s))
}

function apply(s: Tracked, line: string, live: boolean) {
  if (s.source === 'claude') return applyClaude(s, line, live)
  let o: { type?: string; payload?: Record<string, unknown> }
  try {
    o = JSON.parse(line)
  } catch {
    return
  }
  const p = o.payload ?? {}
  s.subagent?.transcript.apply(o.type, p)
  const kind = `${o.type}/${p.type ?? ''}`
  if (o.type === 'session_meta') {
    // Filhos com fork carregam também os session_meta herdados do pai. A identidade é a primeira linha.
    if (s.codexIdentityRead) return
    s.codexIdentityRead = true
    s.id = String(p.id ?? s.id)
    if (typeof p.cwd === 'string') s.cwd = p.cwd
    const git = p.git as { branch?: string } | undefined
    if (git?.branch) s.branch = git.branch
    const source = p.source as { subagent?: { thread_spawn?: { parent_thread_id?: string; agent_path?: string; agent_nickname?: string } } } | undefined
    const spawn = source?.subagent?.thread_spawn
    if (typeof spawn?.parent_thread_id === 'string' && spawn.parent_thread_id !== s.id) {
      const name = typeof spawn.agent_path === 'string' ? spawn.agent_path.split('/').filter(Boolean).at(-1) : undefined
      s.subagent = {
        parentId: spawn.parent_thread_id,
        name: name || (typeof spawn.agent_nickname === 'string' ? spawn.agent_nickname : '') || 'Subagente',
        transcript: new CodexSubagentTranscript(s.id, typeof spawn.agent_path === 'string' ? spawn.agent_path : undefined)
      }
    }
  } else if (o.type === 'turn_context') {
    if (typeof p.cwd === 'string') s.cwd = p.cwd
    sawModel('codex', p.model, Date.parse(String((o as { timestamp?: string }).timestamp ?? '')) || s.updatedAt)
  } else if (kind === 'response_item/message' && p.role === 'user' && !s.title) {
    // primeira mensagem de verdade do usuário (ignora blocos de contexto injetados: começam com "<",
    // ou são o AGENTS.md que o Codex coloca antes do pedido)
    const t = textOf(p.content)
    if (t && !t.startsWith('<') && !/^#\s*AGENTS\.md/i.test(t)) {
      s.request = cleanRequest(t)
      s.title = s.request.slice(0, 90)
    }
  } else if (kind === 'event_msg/token_count') {
    sawCodexLimits(p.rate_limits, Date.parse(String((o as { timestamp?: string }).timestamp ?? '')) || s.updatedAt)
    const ctx = codexContext(p.info)
    if (ctx) {
      s.context = ctx
      if (live) handlers?.onContext?.(s.id, ctx)
    }
  } else if (kind === 'event_msg/task_started') {
    s.running = true
    if (s.subagent) s.subagent.stopped = false
    s.stale = false
    s.startedAt = Number(p.started_at) ? Number(p.started_at) * 1000 : Date.now()
    s.completedAt = null
  } else if (kind === 'event_msg/task_complete') {
    s.running = false
    s.completedAt = Number(p.completed_at) ? Number(p.completed_at) * 1000 : Date.now()
    s.durationMs = Number(p.duration_ms) || null
    s.lastMessage = typeof p.last_agent_message === 'string' ? plainText(p.last_agent_message).slice(0, 600) : null
    finished(s, live)
  } else if (kind === 'event_msg/turn_aborted' && s.subagent) {
    s.running = false
    s.subagent.stopped = true
    s.completedAt = Date.now()
  }
}

interface ClaudeLine {
  type?: string
  subtype?: string
  cwd?: string
  gitBranch?: string
  sessionId?: string
  timestamp?: string
  isMeta?: boolean
  isSidechain?: boolean
  customTitle?: string
  summary?: string
  message?: { role?: string; model?: string; stop_reason?: string | null; content?: unknown }
}

/** Texto digitado pelo usuário (não resultado de ferramenta nem mensagem interna). */
function claudeUserText(o: ClaudeLine): string | null {
  if (o.isMeta || o.isSidechain) return null
  const c = o.message?.content
  const text = typeof c === 'string' ? c : Array.isArray(c) && !c.some((x) => x?.type === 'tool_result') ? textOf(c) : ''
  const t = text.trim()
  return t && !t.startsWith('<') ? t : null
}

function applyClaude(s: Tracked, line: string, live: boolean) {
  let o: ClaudeLine
  try {
    o = JSON.parse(line)
  } catch {
    return
  }
  if (o.sessionId) s.id = o.sessionId
  if (o.cwd) s.cwd = o.cwd
  if (o.gitBranch && o.gitBranch !== 'HEAD') s.branch = o.gitBranch
  if (o.type === 'custom-title' && o.customTitle) s.customTitle = o.customTitle
  if (o.type === 'summary' && o.summary && !s.customTitle) s.customTitle = o.summary
  if (o.isSidechain) return
  const ts = o.timestamp ? Date.parse(o.timestamp) || Date.now() : Date.now()

  if (o.type === 'user') {
    const text = claudeUserText(o)
    if (text?.startsWith('[Request interrupted')) {
      // o usuário parou no meio: encerra sem avisar como "terminou"
      s.running = false
      s.completedAt = ts
      s.durationMs = ts - s.startedAt
      return
    }
    if (text) {
      s.running = true
      s.stale = false
      s.startedAt = ts
      s.completedAt = null
      s.request = cleanRequest(text)
      s.title = s.request.slice(0, 90)
    }
  } else if (o.type === 'assistant') {
    sawModel('claude', o.message?.model, ts)
    const stop = o.message?.stop_reason
    if (stop === 'end_turn') {
      if (!s.running) return // resposta curta fora de uma vez (ex.: aviso de tarefa em segundo plano)
      s.running = false
      s.completedAt = ts
      s.durationMs = ts - s.startedAt
      const txt = textOf(o.message?.content)
      s.lastMessage = txt ? plainText(txt).slice(0, 600) : s.lastMessage
      finished(s, live)
    } else if (!s.running) {
      // atividade sem pedido novo: leitura começou no meio do arquivo, ou o agente retomou sozinho
      s.running = true
      s.stale = false
      s.startedAt = ts
      s.completedAt = null
    }
  }
}

function readNew(file: string, live: boolean, source: AgentSession['source']) {
  let st
  try {
    st = statSync(file)
  } catch {
    return
  }
  let s = tracked.get(file)
  if (!s) {
    s = {
      file, offset: 0, partial: '', id: path.basename(file, '.jsonl'), source, title: '', cwd: '', branch: null,
      running: false, stale: false, startedAt: st.birthtimeMs, completedAt: null, durationMs: null, lastMessage: null,
      updatedAt: st.mtimeMs
    }
    // primeira leitura de um arquivo enorme: só o final; a primeira linha (cortada) é descartada
    if (st.size > TAIL_BYTES) {
      s.offset = st.size - TAIL_BYTES
      s.partial = '\u0000'
      // a primeira linha tem a identidade da sessão (no Codex: id, pasta e linha de trabalho)
      const first = firstLine(file)
      if (first) apply(s, first, false)
    }
    tracked.set(file, s)
  }
  if (st.size < s.offset) {
    s.offset = 0 // arquivo recriado
    s.partial = ''
    s.codexIdentityRead = false
    s.subagent = undefined
  }
  if (st.size === s.offset) return
  const fd = openSync(file, 'r')
  try {
    const len = Math.min(st.size - s.offset, 32 * 1024 * 1024)
    const buf = Buffer.alloc(len)
    const n = readSync(fd, buf, 0, len, s.offset)
    s.offset += n
    let text = s.partial + buf.subarray(0, n).toString('utf8')
    if (s.partial === '\u0000') text = text.slice(text.indexOf('\n') + 1)
    const lines = text.split('\n')
    s.partial = lines.pop() ?? ''
    for (const l of lines) if (l.trim()) apply(s, l, live)
    s.updatedAt = st.mtimeMs
  } finally {
    closeSync(fd)
  }
}

function firstLine(file: string): string | null {
  const fd = openSync(file, 'r')
  try {
    const buf = Buffer.alloc(256 * 1024)
    const n = readSync(fd, buf, 0, buf.length, 0)
    const text = buf.subarray(0, n).toString('utf8')
    const end = text.indexOf('\n')
    return end > 0 ? text.slice(0, end) : null
  } finally {
    closeSync(fd)
  }
}

const RECENT_MS = 12 * 3600_000

/** Sessões do Codex mexidas recentemente (pastas AAAA/MM/DD de hoje e de ontem). */
function codexFiles(): string[] {
  const root = sessionsDir()
  const out: string[] = []
  const days = [0, 1].map((d) => {
    const dt = new Date(Date.now() - d * 86400_000)
    return path.join(root, String(dt.getFullYear()), String(dt.getMonth() + 1).padStart(2, '0'), String(dt.getDate()).padStart(2, '0'))
  })
  for (const dir of days) {
    try {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith('.jsonl')) continue
        const full = path.join(dir, f)
        if (Date.now() - statSync(full).mtimeMs < RECENT_MS) out.push(full)
      }
    } catch {
      /* dia sem sessões */
    }
  }
  return out
}

/** Sessões do Claude mexidas recentemente (uma pasta por projeto, sem as subpastas de subagentes). */
function claudeFiles(): string[] {
  const root = claudeDir()
  const out: string[] = []
  let dirs: string[] = []
  try {
    dirs = readdirSync(root)
  } catch {
    return out
  }
  for (const d of dirs) {
    const dir = path.join(root, d)
    try {
      if (Date.now() - statSync(dir).mtimeMs > 7 * 86400_000) continue
      for (const f of readdirSync(dir)) {
        if (!f.endsWith('.jsonl')) continue
        const full = path.join(dir, f)
        if (Date.now() - statSync(full).mtimeMs < RECENT_MS) out.push(full)
      }
    } catch {
      /* sem permissão */
    }
  }
  return out
}

function scanAll(live: boolean) {
  for (const f of codexFiles()) readNew(f, live, 'codex')
  for (const f of claudeFiles()) readNew(f, live, 'claude')
}

/**
 * Consumo do Codex sem sessão recente: o CLI só grava os limites nos registros das sessões, então sem uso nas
 * últimas horas o painel ficava sem o ChatGPT. Lê o fim da sessão mais nova dos últimos 14 dias e aproveita o
 * último registro de limites que houver (o painel mostra de quando ele é).
 */
function seedCodexLimits() {
  if (codexLimits) return
  const root = sessionsDir()
  const files: { file: string; mtime: number }[] = []
  for (let d = 0; d < 14; d++) {
    const dt = new Date(Date.now() - d * 86400_000)
    const dir = path.join(root, String(dt.getFullYear()), String(dt.getMonth() + 1).padStart(2, '0'), String(dt.getDate()).padStart(2, '0'))
    try {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith('.jsonl')) continue
        const full = path.join(dir, f)
        files.push({ file: full, mtime: statSync(full).mtimeMs })
      }
    } catch {
      /* dia sem sessões */
    }
  }
  // da mais nova para a mais antiga: a primeira que tiver limites vale (uma sessão pode ter morrido antes de gravar)
  for (const { file, mtime } of files.sort((a, b) => b.mtime - a.mtime).slice(0, 30)) {
    try {
      const size = statSync(file).size
      const fd = openSync(file, 'r')
      const len = Math.min(size, 512 * 1024)
      const buf = Buffer.alloc(len)
      readSync(fd, buf, 0, len, size - len)
      closeSync(fd)
      for (const line of buf.toString('utf8').split('\n').reverse()) {
        if (!line.includes('rate_limits')) continue
        try {
          const o = JSON.parse(line) as { timestamp?: string; payload?: { type?: string; rate_limits?: unknown } }
          if (o.payload?.type === 'token_count' && o.payload.rate_limits) {
            sawCodexLimits(o.payload.rate_limits, Date.parse(String(o.timestamp ?? '')) || mtime)
            return
          }
        } catch {
          /* linha cortada */
        }
      }
    } catch {
      /* sem leitura: tenta a próxima */
    }
  }
}

function publicView(s: Tracked): AgentSession {
  const { file: _f, offset: _o, partial: _p, subagent: _subagent, codexIdentityRead: _identity, customTitle, ...rest } = s
  const title = (s.source === 'codex' ? threadName(s.id) : customTitle) || s.title
  return { ...rest, title }
}

export function listAgents(): AgentSession[] {
  const now = Date.now()
  const list: AgentSession[] = []
  for (const s of tracked.values()) {
    if (s.subagent) continue
    if (!s.cwd || (!s.title && !s.customTitle)) continue
    if (handlers?.isOwn && !handlers.isOwn(s.id)) continue
    // sem movimento há muito tempo "trabalhando": o app provavelmente foi fechado no meio
    s.stale = s.running && now - s.updatedAt > STALE_MS
    if (s.running && !s.stale) list.push(publicView(s))
    else if (!s.running && s.completedAt && now - s.completedAt < KEEP_FINISHED_MS) list.push(publicView(s))
  }
  return list.sort((a, b) => Number(b.running) - Number(a.running) || (b.completedAt ?? b.startedAt) - (a.completedAt ?? a.startedAt))
}

function emit() {
  if (handlers?.onSubagent) {
    const byId = new Map([...tracked.values()].map((s) => [s.id, s]))
    for (const s of tracked.values()) {
      if (!s.subagent || (!s.running && s.completedAt === null)) continue
      let root = s.subagent.parentId
      const seen = new Set([s.id])
      while (!seen.has(root) && byId.get(root)?.subagent) {
        seen.add(root)
        root = byId.get(root)!.subagent!.parentId
      }
      if (seen.has(root) || (handlers.isOwn && !handlers.isOwn(root))) continue
      const update: SubagentUpdate = {
        id: `codex:${s.id}`, nativeId: s.id, provider: 'codex', name: s.subagent.name,
        parentId: s.subagent.parentId === root ? undefined : `codex:${s.subagent.parentId}`,
        status: s.running ? 'live' : s.subagent.stopped ? 'stopped' : 'done',
        result: !s.running && !s.subagent.stopped ? s.lastMessage ?? undefined : undefined,
        activity: s.running ? s.subagent.transcript.activity : undefined
      }
      const { transcript } = s.subagent
      const signature = JSON.stringify([root, update, transcript.revision])
      if (publishedSubagents.get(s.id) === signature) continue
      if (transcript.blocks.length) update.blocks = structuredClone(transcript.blocks)
      handlers.onSubagent(root, update)
      publishedSubagents.set(s.id, signature)
    }
  }
  handlers?.onUpdate(listAgents())
}

function onFileEvent(file: string, source: AgentSession['source']) {
  clearTimeout(debounce.get(file))
  debounce.set(
    file,
    setTimeout(() => {
      readNew(file, true, source)
      emit()
    }, 250)
  )
}

function watchDir(root: string, source: AgentSession['source'], accept: (rel: string) => boolean) {
  if (!existsSync(root)) return
  try {
    watchers.push(
      watch(root, { recursive: true }, (_ev, name) => {
        const rel = name ? String(name) : ''
        if (rel.endsWith('.jsonl') && accept(rel)) onFileEvent(path.join(root, rel), source)
      })
    )
  } catch {
    /* sem watch recursivo: fica só a conferência periódica */
  }
}

export function startAgentWatch(h: AgentHandlers) {
  stopAgentWatch()
  handlers = h
  startedAt = Date.now()
  scanAll(false)
  seedCodexLimits()
  emit()
  watchDir(sessionsDir(), 'codex', () => true)
  // Claude: só <projeto>/<sessão>.jsonl (subagentes ficam em subpastas e não contam)
  watchDir(claudeDir(), 'claude', (rel) => rel.split(/[\\/]/).length === 2)
  // reserva: o fs.watch pode perder eventos; a cada 5s confere os arquivos recentes
  poll = setInterval(() => {
    scanAll(true)
    emit()
  }, 5000)
}

export function stopAgentWatch() {
  for (const w of watchers) w.close()
  watchers = []
  if (poll) clearInterval(poll)
  poll = null
  tracked.clear()
  publishedSubagents.clear()
}
