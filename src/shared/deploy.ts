/**
 * Deploy pelo Ovseer: cada repositório declara em `.ovseer/deploy.json` como o app sobe e acompanha o seu
 * deploy. Dois tipos de adaptador:
 * - `console`: um servidor local (como o deploy-console do Flexi) com a API de releases, fases, eventos e
 *   trava compartilhada; o manifesto diz quais fases do motor entram em cada etapa.
 * - `script`: um comando de shell (como `make deploy`) que o app roda na raiz do repositório; o script marca
 *   a etapa em que está com linhas `[ovseer] etapa <id>` na saída, e o código de saída decide o resultado.
 * Nos dois casos o app desenha a mesma lista numerada de etapas.
 */

export interface DeployStepSpec {
  id: string
  title: string
  /** Fases do motor que compõem a etapa, na ordem em que acontecem */
  phases: string[]
}

interface DeployManifestBase {
  ovseer: 'deploy'
  version: 1
  /** Nome mostrado no botão e no serviço que sobe o console (padrão: "Deploy") */
  name: string
  steps: DeployStepSpec[]
  /** Identificação explícita opcional; sem project, usa o origin do Git. Ambientes distintos precisam ser declarados. */
  lock?: { project?: string; environment?: string }
}
export interface DeployConsoleManifest extends DeployManifestBase {
  kind: 'console'
  /** Comando de shell que sobe o console, rodando na raiz do repositório */
  start: string
  /** Porta local em que o console responde */
  port: number
}
/** Alvo escolhido na hora do deploy (uma loja, um ambiente…); o id entra no comando no lugar de {target} */
export interface DeployTargetSpec {
  id: string
  title: string
}
export interface DeployScriptManifest extends DeployManifestBase {
  kind: 'script'
  /** Comando de shell do deploy, rodando na raiz do repositório; com alvos, contém {target} */
  command: string
  targets?: DeployTargetSpec[]
}
export type DeployManifest = DeployConsoleManifest | DeployScriptManifest

/** Linha que o script emite ao entrar numa etapa: `[ovseer] etapa <id>` */
export const DEPLOY_STEP_MARKER = /^\[ovseer\] etapa ([a-z0-9_-]+)\s*$/i
export const stripAnsi = (text: string) => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '')

/** Etapas padrão do adaptador `console`, iguais aos blocos do console do Flexi */
export const DEFAULT_CONSOLE_STEPS: DeployStepSpec[] = [
  { id: 'preflight', title: 'Preflight', phases: ['preflight'] },
  { id: 'plan', title: 'Plano', phases: ['plan'] },
  { id: 'tests', title: 'Testes', phases: ['tests'] },
  { id: 'tag', title: 'Tag da release', phases: ['publish_release_tag'] },
  { id: 'images', title: 'Imagens', phases: ['publish_images'] },
  { id: 'workers-prep', title: 'Workers (preparação)', phases: ['workers_preflight', 'prepare_workers', 'typesense', 'workers_typesense'] },
  { id: 'systems', title: 'Sistemas', phases: ['prepare_systems', 'deploy_systems'] },
  { id: 'workers', title: 'Workers', phases: ['workers_hybrid', 'workers_strict', 'workers_completion'] },
  { id: 'validation', title: 'Validação', phases: ['validation'] },
  { id: 'conclusion', title: 'Conclusão', phases: ['conclusion'] }
]

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Lê e valida o manifesto; erros vêm em linguagem de usuário, para a tela mostrar */
export function parseDeployManifest(text: string): DeployManifest {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('O arquivo .ovseer/deploy.json não é um JSON válido.')
  }
  if (!isRecord(raw) || raw.ovseer !== 'deploy') throw new Error('O arquivo .ovseer/deploy.json precisa ter "ovseer": "deploy".')
  if (raw.version !== 1) throw new Error('Versão do .ovseer/deploy.json não suportada (esperada: 1).')
  if (raw.kind !== 'console' && raw.kind !== 'script') throw new Error(`Tipo de deploy não suportado: ${String(raw.kind)} (esperado: "console" ou "script").`)
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Deploy'
  let lock: DeployManifestBase['lock']
  if (raw.lock !== undefined) {
    if (!isRecord(raw.lock) || ['project', 'environment'].some((key) => raw.lock && (raw.lock as Record<string, unknown>)[key] !== undefined
      && (typeof (raw.lock as Record<string, unknown>)[key] !== 'string' || !(raw.lock as Record<string, string>)[key].trim() || (raw.lock as Record<string, string>)[key].length > 100))) {
      throw new Error('"lock" precisa de "project" e/ou "environment" como identificadores de até 100 caracteres.')
    }
    lock = { ...(typeof raw.lock.project === 'string' ? { project: raw.lock.project.trim() } : {}), ...(typeof raw.lock.environment === 'string' ? { environment: raw.lock.environment.trim() } : {}) }
  }
  const parseSteps = (required: boolean): DeployStepSpec[] | null => {
    if (raw.steps === undefined) {
      if (required) throw new Error('O .ovseer/deploy.json de tipo "script" precisa da lista "steps" (id e title de cada etapa).')
      return null
    }
    if (!Array.isArray(raw.steps) || !raw.steps.length) throw new Error('"steps" do .ovseer/deploy.json precisa ser uma lista com pelo menos uma etapa.')
    const steps = raw.steps.map((s, i) => {
      const phasesOk = s && typeof s === 'object' && 'phases' in s ? Array.isArray((s as { phases: unknown }).phases) && ((s as { phases: unknown[] }).phases).every((p) => typeof p === 'string') : true
      if (!isRecord(s) || typeof s.id !== 'string' || !/^[a-z0-9_-]+$/i.test(s.id) || typeof s.title !== 'string' || !phasesOk) {
        throw new Error(`Etapa ${i + 1} do .ovseer/deploy.json precisa de "id" (letras, números, - e _), "title" e, se houver, "phases".`)
      }
      return { id: s.id, title: s.title, phases: Array.isArray(s.phases) ? (s.phases as string[]) : [s.id] }
    })
    if (new Set(steps.map((st) => st.id)).size !== steps.length) throw new Error('As etapas do .ovseer/deploy.json têm "id" repetido.')
    return steps
  }
  if (raw.kind === 'script') {
    if (typeof raw.command !== 'string' || !raw.command.trim()) throw new Error('O .ovseer/deploy.json de tipo "script" precisa do "command" do deploy.')
    const command = raw.command.trim()
    let targets: DeployTargetSpec[] | undefined
    if (raw.targets !== undefined) {
      if (!Array.isArray(raw.targets) || !raw.targets.length) throw new Error('"targets" do .ovseer/deploy.json precisa ser uma lista com pelo menos um alvo.')
      targets = raw.targets.map((t, i) => {
        if (!isRecord(t) || typeof t.id !== 'string' || !/^[a-z0-9_-]+$/i.test(t.id) || typeof t.title !== 'string' || !t.title.trim()) {
          throw new Error(`Alvo ${i + 1} do .ovseer/deploy.json precisa de "id" (letras, números, - e _) e "title".`)
        }
        return { id: t.id, title: t.title.trim() }
      })
      if (new Set(targets.map((t) => t.id)).size !== targets.length) throw new Error('Os alvos do .ovseer/deploy.json têm "id" repetido.')
      if (!command.includes('{target}')) throw new Error('Com "targets", o "command" do .ovseer/deploy.json precisa conter {target}.')
    } else if (command.includes('{target}')) {
      throw new Error('O "command" usa {target}, mas o .ovseer/deploy.json não declara "targets".')
    }
    return { ovseer: 'deploy', version: 1, kind: 'script', name, command, steps: parseSteps(true)!, ...(targets ? { targets } : {}), ...(lock ? { lock } : {}) }
  }
  if (typeof raw.start !== 'string' || !raw.start.trim()) throw new Error('O .ovseer/deploy.json precisa do comando "start" que sobe o console.')
  const port = Number(raw.port)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('A "port" do .ovseer/deploy.json precisa ser um inteiro entre 1024 e 65535.')
  return { ovseer: 'deploy', version: 1, kind: 'console', name, start: raw.start.trim(), port, steps: parseSteps(false) ?? DEFAULT_CONSOLE_STEPS, ...(lock ? { lock } : {}) }
}

// ---------- o que a API do console devolve ----------

export type DeployPhaseStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped'

export interface DeployImageProgress {
  stage: 'building' | 'uploading' | 'caching' | 'publishing' | 'completed' | 'reusing' | 'reused' | 'existing'
  uploaded_bytes?: number
  total_bytes?: number
  bytes_per_second?: number
}

export interface DeployPhase {
  status: DeployPhaseStatus | string
  started_at?: string
  completed_at?: string
  failed_at?: string
  error?: string
  result?: Record<string, unknown>
  image_progress?: Partial<Record<'backend' | 'frontend', DeployImageProgress>>
}

const imageUploadLabels: Record<DeployImageProgress['stage'], string> = {
  building: 'Aguardando', uploading: 'Enviando', caching: 'Concluído', publishing: 'Concluído',
  completed: 'Concluído', reusing: 'Reutilizando', reused: 'Imagem reutilizada', existing: 'Imagem já publicada'
}

const imageActivities: Record<DeployImageProgress['stage'], { title: string; description: string }> = {
  building: { title: 'Criando a imagem', description: 'Preparando os arquivos que serão publicados para o deploy.' },
  uploading: { title: 'Enviando os arquivos da imagem', description: '' },
  caching: { title: 'Enviando cache do build', description: 'Os arquivos da imagem já foram enviados. O cache acelera os próximos builds.' },
  publishing: { title: 'Finalizando a publicação', description: 'Registrando a imagem enviada para que ela possa ser usada no deploy.' },
  completed: { title: 'Imagem pronta para o deploy', description: '' },
  reusing: { title: 'Reutilizando imagem publicada', description: 'Preparando para esta versão uma imagem já publicada.' },
  reused: { title: 'Imagem reutilizada', description: '' },
  existing: { title: 'Imagem já publicada', description: '' }
}

export function deployImageRows(phase: DeployPhase | undefined) {
  if (!phase?.image_progress || !['running', 'failed'].includes(phase.status)) return []
  return (['backend', 'frontend'] as const).map((component) => {
    const item = phase.image_progress?.[component]
    const stage = item?.stage
    const reused = stage === 'reusing' || stage === 'reused' || stage === 'existing'
    const interrupted = phase.status === 'failed'
    const buildLabel = !stage ? 'Aguardando' : reused ? 'Dispensado' : stage === 'building' ? (interrupted ? 'Interrompido' : 'Em andamento') : 'Concluído'
    const active = !!stage && ['building', 'uploading', 'caching', 'publishing', 'reusing'].includes(stage)
    const uploadInterrupted = interrupted && stage && ['uploading', 'reusing'].includes(stage)
    const activity = stage ? imageActivities[stage] : { title: 'Aguardando início', description: '' }
    const total = item?.total_bytes ?? 0
    const transferred = item?.uploaded_bytes ?? 0
    return {
      component,
      label: component === 'backend' ? 'Backend' : 'Frontend',
      buildLabel,
      uploadLabel: uploadInterrupted ? 'Interrompido' : imageUploadLabels[stage ?? 'building'],
      active: active && !interrupted,
      activity: active && interrupted ? 'Publicação interrompida' : activity.title,
      description: active && interrupted ? 'Consulte o erro da etapa Imagens.' : activity.description,
      // Os bytes recebidos descrevem o envio da imagem, não o cache nem o registro final.
      percent: stage === 'uploading' && total > 0 ? Math.floor(100 * transferred / total) : null,
      transferred,
      total,
      speed: phase.status === 'running' && stage === 'uploading' ? item?.bytes_per_second : undefined
    }
  })
}

export interface DeployTestGroup {
  file: string
  total: number
  passed: number
  failed: number
}

export interface DeployRelease {
  event_sequence?: number
  tag: string
  /** Alvo escolhido (deploy por script com targets) */
  target?: string
  /** validating, running, failed, critical_passed, completed… (status efetivo calculado pelo console) */
  status: string
  commit?: string
  operator_arn?: string
  previous_tag?: string
  created_at?: string
  updated_at?: string
  effective_strategy?: string
  typesense_first?: boolean
  failure_phase?: string
  failure_detail?: string
  last_attempt?: {
    operation: string
    status: 'running' | 'completed' | 'failed'
    host: string
    user: string
    started_at: string
    finished_at?: string
    error?: string
    phase?: string
  } | null
  phases: Record<string, DeployPhase>
}

export interface DeployOperation {
  operation_id: string
  name: string
  started_at: string
  release_tag: string
  cancellable: boolean
  cancel_requested_at?: string
}

export interface DeployTestProgress {
  root: string
  tag: string
  operationId: string
  total: number
  passed: number
  failed: number
}

export interface DeployLockHolder {
  tag?: string
  operation?: string
  host?: string
  user?: string
  pid?: number
  acquired_at?: string
  status?: string
  released_at?: string
  result?: { status?: string }
}

export interface DeployLock {
  shared?: import('./deploymentLocks').SharedDeploymentLock | null
  engineStatus?: 'free' | 'active'
  status: 'free' | 'active'
  stale: boolean
  location: string
  lock: DeployLockHolder | null
  checked_at: string
  local_host?: string
}

export interface DeployPlanResult {
  plan_id: string
  plan: {
    tag: string
    target?: string
    commit: string
    previous_tag: string
    order: string
    plan?: { build?: { backend?: boolean; frontend?: boolean }; reasons?: string[]; warnings?: string[] }
  }
}

/** Estado do deploy de um repositório, como o menu mostra */
export interface DeploySnapshot {
  /** Console local: parado, subindo (o serviço já roda mas ainda não responde), pronto ou com erro */
  console: 'stopped' | 'starting' | 'ready' | 'error'
  error?: string
  /** Serviço que sobe o console: o cadastrado (registered) ou o que o app propõe cadastrar */
  service?: { registered: boolean; name: string; command: string; cwd: string }
  /** Há trava compartilhada para consultar (só o adaptador console tem) */
  lockSupported: boolean
  /** Endereço do console, para abrir no navegador */
  origin: string
  /** Identificador opaco do processo do console, para confirmar o término sem confundir um reinício. */
  engineSession?: string
  operation: DeployOperation | null
  releases: DeployRelease[]
  /** Última release (com detalhes: progresso dos testes e motivo da falha) */
  current: DeployRelease | null
  expectedTests: number
}

/** Eventos de teste só alteram a operação correspondente e nunca fazem o contador voltar. */
export function applyDeployTestProgress(snapshot: DeploySnapshot, progress: DeployTestProgress): DeploySnapshot {
  if (snapshot.operation?.operation_id !== progress.operationId || snapshot.operation.release_tag !== progress.tag) return snapshot
  const update = (release: DeployRelease): DeployRelease => {
    const tests = release.phases.tests
    if (release.tag !== progress.tag || tests?.status !== 'running') return release
    const result = tests.result ?? {}
    if (Number(result.passed ?? 0) + Number(result.failed ?? 0) > progress.passed + progress.failed) return release
    return { ...release, phases: { ...release.phases, tests: { ...tests, result: {
      ...result, total: Math.max(Number(result.total ?? 0), progress.total), passed: progress.passed, failed: progress.failed
    } } } }
  }
  return { ...snapshot, current: snapshot.current ? update(snapshot.current) : null, releases: snapshot.releases.map(update) }
}

/** Mantém o histórico visível quando a consulta falha, sem afirmar que a operação ainda está ativa. */
export function preserveDeployHistory(previous: DeploySnapshot | null, next: DeploySnapshot): DeploySnapshot {
  if (next.console === 'ready' || !previous?.current) return next
  return { ...next, current: previous.current, releases: previous.releases, expectedTests: previous.expectedTests, operation: null }
}

/** Último estado de deploy de cada projeto recente com manifesto. */
export interface DeployOverviewEntry {
  root: string
  manifest: DeployManifest
  snapshot: DeploySnapshot
}

// ---------- etapas numeradas ----------

export interface DeploySubStep {
  id: string
  title: string
  status: DeployPhaseStatus
  detail: string
}

export interface DeployStepView {
  id: string
  index: number
  title: string
  status: DeployPhaseStatus
  /** Fases do motor que já têm registro, para abrir o log */
  phases: string[]
  startedAt?: string
  endedAt?: string
  detail: string
  error?: string
  subs: DeploySubStep[]
}

const ORDER: DeployPhaseStatus[] = ['pending', 'skipped', 'completed', 'running', 'failed']

function stepStatus(phases: DeployPhase[], specCount: number): DeployPhaseStatus {
  if (!phases.length) return 'pending'
  if (phases.some((p) => p.status === 'failed')) return 'failed'
  if (phases.some((p) => p.status === 'running')) return 'running'
  const done = phases.filter((p) => p.status === 'completed' || p.status === 'skipped')
  if (done.length === phases.length) {
    if (phases.every((p) => p.status === 'skipped')) return 'skipped'
    // uma fase ainda sem registro depois de outra concluída: a etapa está no meio do caminho
    return phases.length < specCount && phases.some((p) => p.status === 'completed') && !phases.some((p) => p.status === 'skipped') ? 'running' : 'completed'
  }
  return 'pending'
}

const groupName = (file: string) => file.replace(/\.tap$/, '')

function testsDetail(result: Record<string, unknown> | undefined, phaseStatus?: string): { detail: string; subs: DeploySubStep[] } {
  if (!result) return { detail: '', subs: [] }
  const total = Number(result.total ?? 0)
  const passed = Number(result.passed ?? 0)
  const failed = Number(result.failed ?? 0)
  const groups = Array.isArray(result.groups) ? (result.groups as DeployTestGroup[]) : []
  const subs: DeploySubStep[] = groups.map((g) => ({
    id: g.file,
    title: groupName(g.file),
    status: g.failed > 0 ? 'failed' : g.passed >= g.total && g.total > 0 ? 'completed' : phaseStatus === 'completed' ? 'completed' : phaseStatus === 'failed' ? 'failed' : 'running',
    detail: `${g.passed} / ${g.total}${g.failed ? ` · ${g.failed} falhas` : ''}`
  }))
  const detail = total ? `${passed} / ${total} · ${failed} ${failed === 1 ? 'falha' : 'falhas'}` : ''
  return { detail, subs }
}

/** Monta as etapas numeradas de uma release (ou todas pendentes, sem release) */
export function buildDeploySteps(manifest: Pick<DeployManifest, 'steps'>, release: DeployRelease | null): DeployStepView[] {
  return manifest.steps.map((spec, i) => {
    const present = spec.phases.map((name) => [name, release?.phases?.[name]] as const).filter((e): e is readonly [string, DeployPhase] => !!e[1])
    const phases = present.map(([, p]) => p)
    // A confirmação final não existia nas releases antigas; sua ausência não invalida uma conclusão já registrada.
    const requiredPhases = spec.phases.filter((name) => name !== 'workers_completion' || release?.phases?.workers_completion)
    let status = stepStatus(phases, requiredPhases.length)
    // release que já não roda (falhou, orquestração interrompida) não pode ter etapa "em andamento"
    if (status === 'running' && release && !isLiveRelease(release)) status = 'failed'
    const partial = release?.status === 'critical_passed' && spec.phases.some((name) => ['workers_hybrid', 'workers_completion', 'validation', 'conclusion'].includes(name))
    if (partial) status = 'pending'
    const starts = phases.map((p) => p.started_at).filter((s): s is string => !!s).sort()
    const ends = phases.map((p) => p.completed_at ?? p.failed_at).filter((s): s is string => !!s).sort()
    const failed = phases.find((p) => p.status === 'failed')
    let detail = ''
    let subs: DeploySubStep[] = []
    if (spec.phases.includes('tests')) {
      const t = testsDetail(release?.phases?.tests?.result, release?.phases?.tests?.status)
      detail = t.detail
      subs = t.subs
    } else if (partial) {
      detail = 'Etapa crítica aprovada; conclusão de todos os workers não confirmada.'
    } else if (spec.phases.includes('workers_completion') && release?.phases.workers_completion?.status === 'running') {
      detail = 'Aguardando a atualização de todos os workers.'
    } else if (status === 'skipped') {
      const reason = phases.map((p) => p.result?.reason).find((r): r is string => typeof r === 'string')
      detail = reason ?? 'pulada'
    }
    return {
      id: spec.id,
      index: i + 1,
      title: spec.title,
      status,
      phases: present.map(([name]) => name),
      startedAt: starts[0],
      endedAt: status === 'running' || partial ? undefined : ends[ends.length - 1],
      detail,
      error: failed?.error == null ? undefined : stripAnsi(failed.error),
      subs
    }
  })
}

/** Falha da release, inclusive quando aconteceu fora das etapas declaradas no manifesto. */
export function releaseFailure(release: DeployRelease | null, steps: DeployStepView[]): { title: string; summary: string; detail: string } | null {
  if (release?.last_attempt?.status === 'failed' && release.last_attempt.phase === 'orquestracao_local') {
    const detail = stripAnsi(release.last_attempt.error ?? '').trim() || 'A tentativa falhou sem um motivo registrado.'
    return { title: 'Retomada neste computador', summary: detail.split(/\r?\n/, 1)[0], detail }
  }
  if (release?.status !== 'failed') return null
  const phase = release.failure_phase || Object.entries(release.phases).find(([, p]) => p.status === 'failed')?.[0]
  const step = phase ? steps.find((s) => s.phases.includes(phase)) : steps.find((s) => s.status === 'failed')
  const title = step?.title ?? (phase === 'orquestracao_local' ? 'Orquestração local' : phase?.replace(/[_-]/g, ' ') || 'etapa não identificada')
  const error = stripAnsi((phase && release.phases[phase]?.error) || step?.error || '').trim()
  const detail = stripAnsi(release.failure_detail ?? '').trim() || error || 'O console não registrou o motivo da falha.'
  return { title, summary: error.split(/\r?\n/, 1)[0] || 'Deploy falhou', detail }
}

/** Maior status entre as etapas, para o ponto do botão: falhou > em andamento > concluído > nada */
export function overallStatus(steps: DeployStepView[]): DeployPhaseStatus {
  return steps.reduce<DeployPhaseStatus>((acc, s) => (ORDER.indexOf(s.status) > ORDER.indexOf(acc) ? s.status : acc), 'pending')
}

/** Só a conclusão completa representa deploy terminado; a aprovação crítica é parcial. */
export const isSuccessfulRelease = (r: DeployRelease | null) => !!r && r.status === 'completed'
export const isLiveRelease = (r: DeployRelease | null) => !!r && (r.status === 'running' || r.status === 'validating')

export function releaseStatusLabel(status: string): string {
  switch (status) {
    case 'validating': return 'Validando'
    case 'running': return 'Em andamento'
    case 'failed': return 'Falhou'
    case 'critical_passed': return 'Conclusão dos workers pendente'
    case 'completed': return 'Concluído'
    default: return status
  }
}

/** mm:ss, ou hh:mm:ss a partir de uma hora */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  const mm = `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
  return h ? `${String(h).padStart(2, '0')}:${mm}` : mm
}

/** Linha da trava: quem está com ela e desde quando, em hora local */
export function lockLine(lock: DeployLock, now = Date.now()): string {
  if (lock.status !== 'active' || !lock.lock) return 'Nenhuma trava de deploy ativa.'
  const l = lock.lock
  const since = l.acquired_at ? Date.parse(l.acquired_at) : NaN
  const ago = Number.isFinite(since) ? ` há ${formatDuration(now - since)}` : ''
  const op = l.operation === 'resume' ? 'Retomada' : l.operation === 'rollback' ? 'Rollback' : 'Deploy'
  return `Trava de ${op.toLowerCase()} de ${l.tag ?? '?'} registrada no computador ${l.host ?? '?'} (${l.user ?? '?'})${ago}${lock.stale ? ' · possivelmente abandonada' : ''}`
}

/** Resultado do outro computador não substitui as fases e os logs locais. */
export function remoteReleaseResult(lock: DeployLock | null, release: DeployRelease | null): string | null {
  const holder = lock?.lock
  if (!holder || !release || holder.tag !== release.tag || !lock?.local_host || holder.host === lock.local_host || !holder.host) return null
  const resultStatus = holder.result?.status
  const releasedAt = holder.released_at
  if (lock.status !== 'free' || holder.status !== 'released' || !resultStatus || !releasedAt || !['completed', 'critical_passed', 'failed'].includes(resultStatus)) return null
  const localEnd = Math.max(Date.parse(release.created_at ?? '') || 0, ...Object.values(release.phases).map((p) => Date.parse(p.completed_at ?? p.failed_at ?? '') || 0))
  if (!(Date.parse(releasedAt) > localEnd)) return null
  return `${releaseStatusLabel(resultStatus)} em ${holder.host} (${holder.user ?? '?'}) · ${new Date(releasedAt).toLocaleString('pt-BR')}. As etapas e os logs abaixo são do histórico deste computador.`
}
