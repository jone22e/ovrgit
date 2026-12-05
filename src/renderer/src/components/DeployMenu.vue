<script setup lang="ts">
import { interfaceLocale, t as translate } from '../i18n'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { DeployLock, DeployManifest, DeployOperation, DeployPlanResult, DeploySnapshot, DeployStepView, DeployTestProgress } from '@shared/deploy'
import { applyDeployTestProgress, buildDeploySteps, deployImageRows, formatDuration, isLiveRelease, isSuccessfulRelease, lockLine, preserveDeployHistory, releaseFailure, releaseStatusLabel, remoteReleaseResult } from '@shared/deploy'
import { api, state, toast } from '../store'
import DeployActivity from './DeployActivity.vue'
import Icon from './Icon.vue'

/**
 * Botão "Deploy" ao lado da branch, só nos projetos com `.ovseer/deploy.json`. O menu resume o plano ou
 * a release atual e permite consultar etapas, logs e trava compartilhada.
 * O estado vem do console local de deploy do repositório, que o app sobe como serviço quando preciso.
 */
const open = ref(false)
const root = ref<HTMLElement>()
const menuLeft = ref(0)
const manifest = ref<DeployManifest | null>(null)
const manifestError = ref('')
const snap = ref<DeploySnapshot | null>(null)
const lock = ref<DeployLock | null>(null)
const lockError = ref('')
const lockLoading = ref(false)
const busy = ref<'' | 'console' | 'plan' | 'run' | 'cancel' | 'resume' | 'unlock'>('')
const expanded = ref<string | null>(null)
const logText = ref('')
const logLoading = ref(false)
const planning = ref(false)
const planDetailsOpen = ref(false)
const stepsOpen = ref(false)
const typesenseFirst = ref(false)
const plan = ref<DeployPlanResult | null>(null)
const planError = ref('')
/** Conta os pedidos de plano, para um resultado atrasado não sobrescrever o atual */
let planRequest = 0
const confirmCancel = ref(false)
const confirmUnlock = ref(false)
const confirmResume = ref(false)
/**
 * Verificação em duas etapas: obrigatória no primeiro deploy após abrir o Ovseer.
 * Sem ela ativada (null: ainda não consultada), o app manda para Configurações → Deploy.
 */
const totp = ref<boolean | null>(null)
const authenticated = ref(false)
const authCode = ref('')
const codeOk = computed(() => totp.value === true && (authenticated.value || /^\d{6}$/.test(authCode.value.replace(/\s/g, ''))))
const unlockCodeOk = computed(() => totp.value === true && /^\d{6}$/.test(authCode.value.replace(/\s/g, '')))
const codeArg = () => authenticated.value ? undefined : authCode.value.replace(/\s/g, '')
async function refreshAuthStatus() {
  try {
    const status = await api.deployAuthStatus()
    totp.value = status.enabled
    authenticated.value = status.authenticated
  } catch {
    totp.value = false
    authenticated.value = false
  }
}
function openDeploySettings() {
  try {
    localStorage.setItem('ovseer.settings.section', 'deploy')
  } catch {
    /* só nesta sessão */
  }
  open.value = false
  state.showSettings = true
}
const historyOpen = ref(false)
const now = ref(Date.now())
const lastSnapshotAt = ref<number | null>(null)
let snapshotRequest = 0
let lockRequest = 0
let testProgress: DeployTestProgress | null = null
let unsubscribeTestProgress: (() => void) | undefined

const repoRoot = computed(() => state.repo?.root ?? '')
const activeDeploy = computed(() => state.deployOverview.find(({ root, snapshot }) => root === repoRoot.value && snapshot.operation))
/** Adaptador de script: sem console nem retomada; a reserva compartilhada é feita pelo Ovseer. */
const isScript = computed(() => manifest.value?.kind === 'script')
/** Alvos do deploy (uma loja, um ambiente…): escolhidos a cada novo deploy, sem lembrar o anterior */
const targets = computed(() => (manifest.value?.kind === 'script' ? manifest.value.targets ?? [] : []))
const target = ref('')
const targetTitle = (id?: string) => targets.value.find((t) => t.id === id)?.title ?? id ?? ''
const lockSupported = computed(() => snap.value?.lockSupported !== false)
const consoleState = computed(() => snap.value?.console ?? 'loading')
const operation = computed(() => snap.value?.operation ?? null)
const current = computed(() => {
  const s = snap.value
  if (!s) return null
  if (!s.operation || s.current?.tag === s.operation.release_tag) return s.current
  return s.releases.find((r) => r.tag === s.operation?.release_tag) ?? null
})
const steps = computed(() => (manifest.value ? buildDeploySteps(manifest.value, current.value) : []))
const imageRows = computed(() => deployImageRows(current.value?.phases.publish_images))
const imageNumber = computed(() => new Intl.NumberFormat(interfaceLocale.value, { maximumFractionDigits: 2 }))
const formatMB = (bytes: number) => imageNumber.value.format(bytes / 1e6)
const failure = computed(() => releaseFailure(current.value, steps.value))
const attemptRejected = computed(() => current.value?.last_attempt?.status === 'failed' && current.value.last_attempt.phase === 'orquestracao_local')
const runningStep = computed(() => steps.value.find((s) => s.status === 'running'))
const executing = computed(() => !!operation.value)
const live = computed(() => !!operation.value || isLiveRelease(current.value))
const failed = computed(() => !operation.value && (attemptRejected.value || current.value?.status === 'failed'))
const failureTitle = computed(() => failure.value?.summary ?? 'Deploy falhou')
// Dispensa só esta ocorrência, neste projeto e computador; o histórico continua intacto.
const dismissedFailure = ref('')
const failureKey = computed(() => failed.value && current.value ? JSON.stringify([
  current.value.tag, current.value.event_sequence, current.value.created_at, current.value.updated_at,
  current.value.last_attempt, failure.value,
  Object.entries(current.value.phases).filter(([, phase]) => phase.status === 'failed')
]) : '')
const failureDismissed = computed(() => !!failureKey.value && dismissedFailure.value === failureKey.value)
watch(repoRoot, (root) => {
  try {
    dismissedFailure.value = localStorage.getItem(`ovseer.deploy.dismissedFailure:${root}`) ?? ''
  } catch {
    dismissedFailure.value = ''
  }
}, { immediate: true })
function clearError() {
  if (!failureKey.value || busy.value) return
  dismissedFailure.value = failureKey.value
  stepsOpen.value = false
  expanded.value = null
  confirmResume.value = false
  try {
    localStorage.setItem(`ovseer.deploy.dismissedFailure:${repoRoot.value}`, dismissedFailure.value)
  } catch {
    /* mantém a dispensa nesta sessão */
  }
}
const finishedAt = computed(() => {
  const release = current.value
  const iso = isScript.value ? release?.updated_at : release?.phases?.conclusion?.completed_at
  const date = Date.parse(iso ?? '')
  return Number.isFinite(date) ? new Date(date).toLocaleTimeString(interfaceLocale.value, { hour: '2-digit', minute: '2-digit' }) : ''
})
const failedTests = computed(() => {
  const count = current.value?.phases?.tests?.result?.failed
  return typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : null
})
const snapshotAge = computed(() => {
  if (lastSnapshotAt.value === null) return ''
  const minutes = Math.floor(Math.max(0, now.value - lastSnapshotAt.value) / 60_000)
  return minutes ? ` · dados de ${minutes} min atrás` : ' · dados de menos de 1 min atrás'
})
/** Uma trava sem operação neste console pode ser remota ou ter sido abandonada localmente. */
const lockedWithoutOperation = computed(() => lock.value?.status === 'active' && !operation.value)
const remoteResult = computed(() => remoteReleaseResult(lock.value, current.value))
// Mesmo uma aprovação parcial remota impede oferecer retomada a partir do histórico local antigo.
const remoteSucceeded = computed(() => !!remoteResult.value && ['completed', 'critical_passed'].includes(lock.value?.lock?.result?.status ?? ''))
const triggerState = computed(() => {
  if (executing.value) return { label: runningStep.value ? `Deploy ${runningStep.value.index}/${steps.value.length}` : 'Deploy em execução', tone: 'live' }
  if (busy.value === 'plan') return { label: 'Planejando', tone: 'live' }
  if (busy.value === 'run') return { label: 'Iniciando', tone: 'live' }
  if (consoleState.value === 'ready') {
    if (planning.value && plan.value) return { label: 'Aprovar deploy', tone: 'approval' }
    if (lockedWithoutOperation.value) return { label: 'Trava ativa', tone: 'notice' }
    if (remoteResult.value) return { label: 'Resultado remoto', tone: 'neutral' }
    if ((failed.value && !failureDismissed.value) || (planning.value && planError.value)) return { label: 'Deploy falhou', tone: 'failed' }
    if (current.value?.status === 'critical_passed') return { label: 'Conclusão pendente', tone: 'notice' }
    if (isLiveRelease(current.value)) return { label: 'Sem operação local', tone: 'notice' }
  }
  return { label: manifest.value?.name ?? 'Deploy', tone: 'neutral' }
})
const history = computed(() => (snap.value?.releases ?? []).slice(0, 8))
const elapsed = computed(() => {
  const c = current.value
  const start = Date.parse(operation.value?.started_at || c?.created_at || '')
  const end = executing.value ? now.value : Date.parse(c?.updated_at ?? '')
  return Number.isFinite(start) && Number.isFinite(end) ? formatDuration(end - start) : ''
})
const date = (iso?: string) => (iso ? new Date(iso).toLocaleString(interfaceLocale.value, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '')
const stepTime = (s: DeployStepView) => {
  if (!s.startedAt) return ''
  const end = s.endedAt ? Date.parse(s.endedAt) : s.status === 'running' ? now.value : NaN
  const ms = end - Date.parse(s.startedAt)
  return Number.isFinite(ms) && (ms >= 1000 || s.status === 'running') ? formatDuration(ms) : ''
}
const buildLine = (p: DeployPlanResult) => {
  const b = p.plan.plan?.build ?? {}
  const parts = [b.backend ? 'backend' : '', b.frontend ? 'frontend' : ''].filter(Boolean)
  return parts.length ? parts.join(' e ') : 'nada a reconstruir'
}
const cleanErr = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const emptySnap = (): DeploySnapshot => ({ console: 'stopped', origin: '', operation: null, releases: [], current: null, expectedTests: 0, lockSupported: true })

async function loadManifest() {
  snapshotRequest += 1
  lockRequest += 1
  refreshing = false
  lockLoading.value = false
  stopPlanning()
  manifest.value = null
  manifestError.value = ''
  snap.value = null
  lastSnapshotAt.value = null
  testProgress = null
  lock.value = null
  lockError.value = ''
  open.value = false
  if (!repoRoot.value) return
  const r = repoRoot.value
  const res = await api.deployManifest(r).catch(() => ({ manifest: null, error: 'Não consegui ler o .ovseer/deploy.json.' }))
  if (repoRoot.value !== r) return
  manifest.value = res.manifest
  manifestError.value = res.error ?? ''
  if (manifest.value) void refresh()
}

let refreshing = false
async function refresh() {
  if (!manifest.value || refreshing) return
  refreshing = true
  const request = ++snapshotRequest
  const r = repoRoot.value
  try {
    const s = await api.deploySnapshot(r)
    if (repoRoot.value === r && request === snapshotRequest) {
      snap.value = preserveDeployHistory(snap.value, s)
      if (testProgress) snap.value = applyDeployTestProgress(snap.value, testProgress)
      if (s.console === 'ready' && s.current) lastSnapshotAt.value = Date.now()
    }
  } catch (e) {
    if (repoRoot.value === r && request === snapshotRequest) snap.value = preserveDeployHistory(snap.value, { ...emptySnap(), console: 'error', error: cleanErr(e) })
  } finally {
    if (request === snapshotRequest) refreshing = false
  }
}

/** A trava passa pelo console e pelo S3: um ou dois segundos por consulta */
async function refreshLock() {
  if (!manifest.value || snap.value?.console !== 'ready' || !lockSupported.value || lockLoading.value) return
  lockLoading.value = true
  const request = ++lockRequest
  const r = repoRoot.value
  try {
    const l = await api.deployLock(r)
    if (repoRoot.value === r && request === lockRequest) {
      lock.value = l
      lockError.value = ''
    }
  } catch (e) {
    if (repoRoot.value === r && request === lockRequest) lockError.value = cleanErr(e)
  } finally {
    if (request === lockRequest) lockLoading.value = false
  }
}

// ritmo: fechado, só o ponto do botão a cada 20 s; aberto, 2 s com operação ou console subindo, 6 s parado; trava a cada 20 s
let timer: ReturnType<typeof setInterval> | null = null
let tick = 0
function onTick() {
  now.value = Date.now()
  tick += 1
  if (!manifest.value) return
  const fast = open.value && (live.value || busy.value === 'run' || snap.value?.console === 'starting')
  const every = open.value ? (fast ? 2 : 6) : 20
  if (tick % every === 0) void refresh()
  if (open.value && tick % 20 === 0) void refreshLock()
}

async function toggle() {
  open.value = !open.value
  if (!open.value) return
  positionMenu()
  stepsOpen.value = false
  confirmCancel.value = false
  confirmUnlock.value = false
  confirmResume.value = false
  authCode.value = ''
  void refreshAuthStatus()
  await refresh()
  void refreshLock()
}

async function startConsole() {
  busy.value = 'console'
  try {
    const registered = snap.value?.service?.registered !== false
    await api.deployStartConsole(repoRoot.value)
    if (!registered) toast(translate('Serviço cadastrado em Serviços.'))
    snap.value = { ...(snap.value ?? emptySnap()), console: 'starting' }
  } catch (e) {
    toast(cleanErr(e))
  } finally {
    busy.value = ''
  }
}

/** Abre a tela de novo deploy e já gera o plano; nada é enviado antes da aprovação */
function startPlanning() {
  planning.value = true
  planDetailsOpen.value = false
  plan.value = null
  planError.value = ''
  target.value = ''
  if (!targets.value.length) void makePlan()
}

async function makePlan() {
  if (consoleState.value !== 'ready' || operation.value || busy.value === 'run') return
  const request = ++planRequest
  busy.value = 'plan'
  plan.value = null
  planError.value = ''
  try {
    const result = await api.deployPlan(repoRoot.value, typesenseFirst.value, target.value || undefined)
    if (request === planRequest) plan.value = result
  } catch (e) {
    if (request === planRequest) planError.value = cleanErr(e)
  } finally {
    if (request === planRequest) busy.value = ''
  }
}

function stopPlanning() {
  planRequest += 1
  planning.value = false
  plan.value = null
  planError.value = ''
  if (busy.value === 'plan') busy.value = ''
}

/** Trocar a opção ou o alvo durante a tela de novo deploy refaz o plano */
watch(typesenseFirst, () => {
  if (planning.value) void makePlan()
})
watch(target, (t) => {
  if (planning.value && t) void makePlan()
})
const changeReasons = computed(() => (plan.value?.plan.plan?.reasons ?? []).slice(0, 6))

function acceptOperation(op: DeployOperation) {
  // A resposta de início é mais recente que consultas disparadas antes da aprovação.
  snapshotRequest += 1
  refreshing = false
  lockRequest += 1
  lockLoading.value = false
  lockError.value = ''
  snap.value = { ...(snap.value ?? emptySnap()), console: 'ready', operation: op }
  stopPlanning()
  void refreshLock()
}

async function runDeploy() {
  if (!plan.value || !codeOk.value || busy.value === 'run' || consoleState.value !== 'ready' || operation.value) return
  const r = repoRoot.value
  busy.value = 'run'
  try {
    const tag = plan.value.plan.tag
    const op = await api.deployRun(r, plan.value.plan_id, codeArg())
    if (repoRoot.value !== r) return
    authCode.value = ''
    acceptOperation(op)
    toast(translate('Deploy {value1} iniciado.', { value1: tag }))
    await refresh()
  } catch (e) {
    toast(cleanErr(e))
  } finally {
    await refreshAuthStatus()
    busy.value = ''
  }
}

async function cancelDeploy() {
  const op = operation.value
  if (!op) return
  busy.value = 'cancel'
  try {
    await api.deployCancel(repoRoot.value, op.operation_id, op.release_tag)
    confirmCancel.value = false
    toast(translate('Cancelamento solicitado.'))
    await refresh()
  } catch (e) {
    toast(cleanErr(e))
  } finally {
    busy.value = ''
  }
}

async function resumeDeploy() {
  const c = current.value
  if (!c) return
  const r = repoRoot.value
  busy.value = 'resume'
  try {
    const op = await api.deployResume(r, c.tag, codeArg())
    if (repoRoot.value !== r) return
    acceptOperation(op)
    authCode.value = ''
    confirmResume.value = false
    toast(translate('Solicitação de retomada de {value1} enviada. Aguarde o resultado no painel.', { value1: c.tag }))
    await refresh()
  } catch (e) {
    toast(cleanErr(e))
  } finally {
    await refreshAuthStatus()
    busy.value = ''
  }
}

async function unlock() {
  busy.value = 'unlock'
  try {
    lock.value = await api.deployReleaseLock(repoRoot.value, authCode.value.replace(/\s/g, ''))
    authCode.value = ''
    confirmUnlock.value = false
    toast(translate('Trava liberada.'))
  } catch (e) {
    toast(cleanErr(e))
  } finally {
    await refreshAuthStatus()
    busy.value = ''
  }
}

async function toggleStep(s: DeployStepView) {
  if (expanded.value === s.id) {
    expanded.value = null
    return
  }
  expanded.value = s.id
  logText.value = ''
  const c = current.value
  if (!c || !s.phases.length) return
  logLoading.value = true
  try {
    const parts = await Promise.all(s.phases.map((p) => api.deployLog(repoRoot.value, c.tag, p).catch(() => '')))
    if (expanded.value === s.id) logText.value = parts.filter(Boolean).join('\n').trim().slice(-6000)
  } finally {
    logLoading.value = false
  }
}

function copyStepError(s: DeployStepView) {
  const text = [s.error, !logLoading.value ? logText.value : ''].filter(Boolean).join('\n\n')
  return copyError(text)
}

async function copyError(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast(translate('Erro copiado.'))
  } catch {
    toast(translate('Não foi possível copiar o erro.'))
  }
}

const onDoc = (e: MouseEvent) => {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false
}
function acceptTestProgress(progress: DeployTestProgress) {
  if (progress.root !== repoRoot.value || progress.operationId !== operation.value?.operation_id || !snap.value) return
  if (testProgress?.operationId === progress.operationId && testProgress.passed + testProgress.failed > progress.passed + progress.failed) return
  testProgress = progress
  snap.value = applyDeployTestProgress(snap.value, progress)
}
function positionMenu() {
  if (open.value && root.value) menuLeft.value = root.value.getBoundingClientRect().left
}
function closeMenu(event?: KeyboardEvent) {
  if (!open.value) return
  event?.stopPropagation()
  open.value = false
  root.value?.querySelector('button')?.focus()
}
onMounted(() => {
  unsubscribeTestProgress = api.onDeployTestProgress(acceptTestProgress)
  document.addEventListener('mousedown', onDoc)
  window.addEventListener('resize', positionMenu)
  timer = setInterval(onTick, 1000)
  void loadManifest()
})
onUnmounted(() => {
  unsubscribeTestProgress?.()
  document.removeEventListener('mousedown', onDoc)
  window.removeEventListener('resize', positionMenu)
  if (timer) clearInterval(timer)
})
watch(repoRoot, () => void loadManifest())
</script>

<template>
  <div v-if="manifest || manifestError" ref="root" class="deploy-menu" @keydown.esc="closeMenu">
    <DeployActivity v-if="activeDeploy && !planning" :deploy="activeDeploy" dropdown :open="open" @click="toggle" />
    <button
      v-else
      type="button"
      class="deploy"
      :class="[triggerState.tone, { on: open, failed: !!manifestError }]"
      :title="manifestError || $t('{value1}: deploy deste projeto pelo Ovseer', { value1: (manifest?.name) })"
      :aria-expanded="open"
      @click="toggle"
    >
      <span v-if="triggerState.tone === 'live'" class="spinner" aria-hidden="true" />
      <Icon v-else-if="triggerState.tone === 'failed' || manifestError" name="alert" :size="12" />
      <Icon v-else-if="triggerState.tone === 'notice'" :name="current?.status === 'critical_passed' && !lockedWithoutOperation ? 'clock' : 'lock'" :size="12" />
      <span>{{ triggerState.label }}</span>
    </button>
    <section v-if="open" class="pop" aria-label="Deploy" :style="{ '--deploy-trigger-left': menuLeft + 'px' }">
      <button type="button" class="ghost icon close" :aria-label="$t('Fechar deploy')" :title="$t('Fechar')" @click="closeMenu()"><Icon name="x" :size="14" /></button>

      <p v-if="manifestError" class="msg err" role="alert">{{ manifestError }}</p>
      <template v-else>
        <p v-if="!snap && !planning" class="msg"><span class="spinner" /> {{ $t('Consultando o console de deploy…') }}</p>
        <div v-else-if="snap && consoleState === 'stopped' && !planning" class="console-off">
          <template v-if="snap.service && !snap.service.registered">
            <p>{{ $t('O console de deploy ainda não está nos seus Serviços.') }}</p>
            <p class="proposal"><strong>{{ snap.service.name }}</strong><span class="mono">{{ snap.service.command }}</span><span class="ellipsis">{{ snap.service.cwd }}</span></p>
            <button class="small primary" :disabled="busy === 'console'" @click="startConsole">{{ $t('Cadastrar e ligar') }}</button>
          </template>
          <template v-else>
            <p>{{ $t('O console de deploy está parado.') }}</p>
            <button class="small primary" :disabled="busy === 'console'" @click="startConsole">{{ $t('Ligar console') }}</button>
          </template>
        </div>
        <p v-else-if="consoleState === 'starting' && !current && !planning" class="msg"><span class="spinner" /> {{ $t('Aguardando resposta do console de deploy…') }}</p>
        <p v-else-if="consoleState === 'error' && !current && !planning" class="msg err" role="alert">{{ snap?.error }}</p>
        <div v-if="consoleState === 'ready' && lockSupported && lockError" class="lockbar broken">
          <Icon name="alert" :size="14" />
          <span class="txt">{{ $t('Não consegui consultar a trava compartilhada:') }} {{ lockError }}</span>
        </div>

        <div v-else-if="consoleState === 'ready' && lockSupported && lockedWithoutOperation && lock" class="lockbar" :class="{ stale: lock.stale }">
          <Icon name="lock" :size="14" />
          <span class="txt">{{ lockLine(lock, now) }}<small v-if="lock.shared" class="shared-lock">{{ $t('Reserva no Ovseer:') }} {{ lock.shared.publisherName }} · {{ lock.shared.machine }} · {{ lock.shared.environment }}. {{ lock.shared.stale ? $t('Sem sinal recente; o bloqueio permanece.') : $t('Bloqueio ativo.') }}</small></span>
          <template v-if="lock.stale">
            <button v-if="!confirmUnlock" class="ghost small" :title="$t('Só depois de confirmar com o outro operador que o deploy foi abandonado')" @click="confirmUnlock = true; authCode = ''">{{ $t('Liberar trava') }}</button>
            <template v-else>
              <input v-if="totp" v-model="authCode" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" class="mono code" :placeholder="$t('código')" spellcheck="false" />
              <button v-if="totp" class="small danger" :disabled="busy === 'unlock' || !unlockCodeOk" @click="unlock">{{ $t('Confirmar liberação') }}</button>
              <button v-else class="small" @click="openDeploySettings">{{ $t('Ativar verificação') }}</button>
            </template>
          </template>
        </div>

        <template v-if="planning && !operation">
          <template v-if="targets.length">
            <h3 class="heading">{{ $t('Novo deploy') }}</h3>
            <div class="targets" :aria-label="$t('Alvo do deploy')">
              <button v-for="t in targets" :key="t.id" class="small" :class="{ primary: target === t.id }" :aria-pressed="target === t.id" :disabled="busy === 'run' || consoleState !== 'ready'" @click="target = t.id">{{ t.title }}</button>
            </div>
          </template>
          <template v-if="targets.length && !target">
            <p class="meta">{{ $t('Escolha o alvo para gerar o plano.') }}</p>
            <button type="button" class="ghost small" @click="stopPlanning">{{ $t('Cancelar') }}</button>
          </template>

          <template v-else-if="busy === 'plan'">
            <div role="status">
              <h3 class="heading">{{ $t('Preparando o plano') }}</h3>
              <p class="meta">{{ isScript ? $t('Conferindo a branch e as alterações locais.') : $t('Conferindo Git, AWS e a trava de deploy.') }} {{ $t('Nada é enviado.') }}</p>
            </div>
            <div class="progress planning-progress" aria-hidden="true"><span /></div>
            <button type="button" class="small" @click="stopPlanning">{{ $t('Cancelar') }}</button>
          </template>

          <template v-else-if="plan">
            <div class="tagline">
              <h3 class="heading mono">{{ plan.plan.tag }}</h3>
              <span v-if="plan.plan.target" class="status target">{{ targetTitle(plan.plan.target) }}</span>
            </div>
            <p class="meta">{{ isScript ? $t('Aguardando aprovação') : buildLine(plan) }}</p>
            <label v-if="!isScript" class="check" :title="$t('Loja virtual antes de Sistemas')">
              {{ $t('Typesense primeiro') }}
              <input v-model="typesenseFirst" type="checkbox" class="switch" role="switch" :disabled="busy === 'run' || consoleState !== 'ready'" />
            </label>
            <ul v-if="plan.plan.plan?.warnings?.length" class="warnings">
              <li v-for="w in plan.plan.plan.warnings" :key="w">{{ w }}</li>
            </ul>

            <div v-if="totp === false" class="auth-off">
              <p><Icon name="lock" :size="13" /> {{ $t('Ative a verificação em duas etapas para aprovar o deploy.') }}</p>
              <button class="small primary" @click="openDeploySettings">{{ $t('Abrir Configurações de Deploy') }}</button>
            </div>
            <form v-else class="auth" @submit.prevent="runDeploy">
              <input v-if="!authenticated" v-model="authCode" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" class="mono code" :placeholder="$t('Código 2FA')" :aria-label="$t('Código do aplicativo autenticador')" spellcheck="false" :disabled="busy === 'run'" />
              <button type="submit" class="approve-btn" :disabled="busy === 'run' || !codeOk || consoleState !== 'ready'" :aria-label="$t('Aprovar e iniciar o deploy {value1}', { value1: (plan.plan.tag) })">{{ busy === 'run' ? $t('Iniciando…') : $t('Aprovar') }}</button>
            </form>

            <div class="actions">
              <button type="button" class="ghost small" :disabled="busy === 'run'" @click="stopPlanning">{{ $t('Descartar') }}</button>
              <span class="spacer" />
              <button type="button" class="ghost small disclosure" :aria-expanded="planDetailsOpen" @click="planDetailsOpen = !planDetailsOpen">{{ $t('Detalhes') }} <Icon name="chevron" :size="11" /></button>
            </div>
            <div v-if="planDetailsOpen" class="plan-details">
              <p class="meta">Commit <span class="mono">{{ plan.plan.commit.slice(0, 8) }}</span> {{ $t('· anterior') }} <span class="mono">{{ plan.plan.previous_tag || '—' }}</span></p>
              <p class="meta">{{ isScript ? $t('Comando') : $t('Ordem') }} · {{ plan.plan.order }}</p>
              <ul v-if="changeReasons.length" class="reasons">
                <li v-for="r in changeReasons" :key="r">{{ r }}</li>
              </ul>
            </div>
          </template>

          <template v-else>
            <h3 class="heading err">{{ $t('Falha ao preparar o plano') }}</h3>
            <p class="meta err" role="alert">{{ planError || $t('Não foi possível gerar o plano.') }}</p>
            <div class="actions">
              <button class="small primary" :disabled="consoleState !== 'ready'" @click="makePlan">{{ $t('Planejar novamente') }}</button>
              <button class="ghost small" @click="stopPlanning">{{ $t('Voltar') }}</button>
            </div>
          </template>
          <div v-if="consoleState !== 'ready'" class="console-notice" :title="snap?.error">
            <span>{{ consoleState === 'stopped' ? $t('O console de deploy está parado.') : $t('Console sem resposta') }}</span>
            <button v-if="consoleState !== 'stopped'" type="button" class="ghost small retry" @click="refresh">{{ $t('Tentar agora') }}</button>
          </div>
        </template>
        <template v-else>
          <p v-if="lockedWithoutOperation && consoleState === 'ready'" class="msg">{{ $t('As etapas são do histórico local. A trava indica uma reserva, e a execução ainda precisa ser confirmada.') }}</p>
          <template v-if="current || operation">
            <div v-if="!failureDismissed" class="summary">
              <div class="tagline">
                <Icon v-if="!operation && !failed && isSuccessfulRelease(current)" class="success-icon" name="check" :size="15" />
                <h3 v-if="operation" class="heading">{{ runningStep?.title ? $t(runningStep.title) : $t('Deploy em execução') }}</h3>
                <h3 v-else-if="failed" class="heading err">{{ $t(failureTitle) }}</h3>
                <h3 v-else-if="current?.status === 'completed'" class="heading">{{ $t('Concluído') }}{{ finishedAt ? ' ' + $t('em {value1}', { value1: (finishedAt) }) : '' }}</h3>
                <h3 v-else-if="isLiveRelease(current)" class="heading">{{ $t('Release marcada como em andamento') }}</h3>
                <h3 v-else-if="current" class="heading">{{ $t(releaseStatusLabel(current.status)) }}</h3>
                <span v-if="operation && elapsed" class="elapsed mono" :title="$t('Tempo decorrido')">{{ elapsed }}</span>
              </div>
              <p v-if="operation" class="meta">{{ runningStep ? $t('Etapa {value1} de {value2}', { value1: (runningStep.index), value2: (steps.length) }) : operation.name }}</p>
              <p v-else-if="attemptRejected && current?.last_attempt" class="meta">{{ $t('Retomada de') }} {{ date(current.last_attempt.finished_at) }} · {{ current.last_attempt.host }} ({{ current.last_attempt.user }})</p>
              <div v-else-if="failed" class="failure-actions">
                <p class="meta">{{ $t('Parou em') }} {{ failure?.title }}.</p>
                <button v-if="failure" type="button" class="ghost small copy-error" @click="copyError(failure.detail)">
                  <Icon name="clipboard" :size="13" /> {{ $t('Copiar erro') }}
                </button>
              </div>
              <p v-else-if="current" class="meta">
                <span class="mono">{{ current.tag }}</span><template v-if="current.target"> · {{ targetTitle(current.target) }}</template><template v-if="failedTests !== null"> · {{ failedTests }} {{ failedTests === 1 ? $t('falha') : $t('falhas') }} {{ $t('nos testes') }}</template>
                <template v-if="isLiveRelease(current) && consoleState === 'ready'"> {{ $t('· sem operação local') }}</template>
              </p>
              <p v-if="remoteResult && !lockedWithoutOperation && !operation" class="meta">{{ remoteResult }}</p>
              <p v-if="current?.status === 'critical_passed'" class="msg">{{ $t('A etapa crítica foi aprovada, mas a conclusão de todos os workers ainda não foi confirmada.') }}</p>
              <p v-if="operation && runningStep?.detail && runningStep.id === 'workers'" class="meta">{{ $t(runningStep.detail) }}</p>
            </div>
            <div v-if="operation || (failed && !failureDismissed)" class="progress" aria-hidden="true"><span v-for="s in steps" :key="s.id" :class="s.status" /></div>
            <div v-if="imageRows.length && !failureDismissed" class="image-progress">
              <section v-for="image in imageRows" :key="image.component" :aria-label="$t(image.label)" :aria-busy="image.active">
                <strong>{{ $t(image.label) }}</strong>
                <p class="image-activity" role="status"><span v-if="image.active" class="spinner" aria-hidden="true" />{{ $t(image.activity) }}</p>
                <p v-if="image.description" class="image-description">{{ $t(image.description) }}</p>
                <div class="image-progress-step"><span>{{ $t('Build da imagem') }}</span><span>{{ $t(image.buildLabel) }}</span></div>
                <div class="image-progress-step"><span>{{ $t('Upload da imagem') }}</span><span>{{ $t(image.uploadLabel) }}</span></div>
                <template v-if="image.percent !== null">
                  <div class="image-progress-metrics mono">{{ image.percent }}% · {{ formatMB(image.transferred) }} / {{ formatMB(image.total) }} MB<template v-if="image.speed"> · {{ formatMB(image.speed) }} MB/s</template></div>
                  <div class="image-progress-track" role="progressbar" :aria-label="$t('Upload da imagem de {value1}', { value1: $t(image.label) })" :aria-valuenow="image.percent"><span :style="{ width: `${image.percent}%` }" /></div>
                </template>
              </section>
            </div>
            <pre v-if="failed && !failureDismissed && failure && failure.detail !== failureTitle" class="failure-detail">{{ failure.detail }}</pre>
            <div v-if="consoleState !== 'ready' && consoleState !== 'stopped' && current" class="console-notice" :title="snap?.error">
              <span>{{ $t('Console sem resposta') }}{{ snapshotAge }}</span>
              <button type="button" class="ghost small retry" @click="refresh">{{ $t('Tentar agora') }}</button>
            </div>
          </template>
          <p v-else-if="consoleState === 'ready'" class="msg">{{ $t('Nenhuma release registrada neste computador.') }}</p>

          <div class="actions">
            <template v-if="consoleState === 'ready' && operation">
              <button v-if="steps.length" type="button" class="ghost small disclosure" :aria-expanded="stepsOpen" @click="stepsOpen = !stepsOpen">{{ $t('Ver etapas') }} <Icon name="chevron" :size="11" /></button>
              <span class="spacer" />
              <button v-if="operation.cancellable && !confirmCancel" class="ghost small interrupt" :disabled="!!operation.cancel_requested_at" @click="confirmCancel = true">
                {{ operation.cancel_requested_at ? $t('Interrompendo…') : $t('Interromper…') }}
              </button>
              <template v-else-if="operation.cancellable">
                <button class="ghost small" @click="confirmCancel = false">{{ $t('Voltar') }}</button>
                <button class="small danger" :disabled="busy === 'cancel' || !!operation.cancel_requested_at" @click="cancelDeploy">{{ $t('Confirmar interrupção') }}</button>
              </template>
            </template>
            <template v-else-if="consoleState === 'ready'">
              <button v-if="!confirmResume" class="small primary new-action" :disabled="lockedWithoutOperation || !!lockError || lockLoading || busy !== ''" :title="lockedWithoutOperation && lock ? lockLine(lock, now) : $t('Gera o plano para aprovação')" @click="startPlanning">{{ failed && !failureDismissed ? $t('Planejar novamente') : $t('Novo deploy') }}</button>
              <template v-if="!isScript && current?.status === 'failed' && !remoteSucceeded">
                <button v-if="!confirmResume" class="ghost small" :disabled="lockedWithoutOperation || busy !== ''" :title="$t('Retoma {value1} de onde parou', { value1: (current.tag) })" @click="totp ? (confirmResume = true, authCode = '') : openDeploySettings()">{{ $t('Retomar') }}</button>
                <template v-else>
                  <input v-if="!authenticated" v-model="authCode" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" class="mono code" :placeholder="$t('Código 2FA')" :aria-label="$t('Código do aplicativo autenticador')" spellcheck="false" @keydown.enter.prevent="codeOk && busy !== 'resume' && resumeDeploy()" />
                  <button class="small primary" :disabled="busy === 'resume' || !codeOk" @click="resumeDeploy">{{ $t('Retomar') }}</button>
                  <button class="ghost small" @click="confirmResume = false">{{ $t('Voltar') }}</button>
                </template>
              </template>
            </template>
            <template v-if="!operation && steps.length">
              <span class="spacer" />
              <button type="button" class="ghost small disclosure" :aria-expanded="stepsOpen" @click="stepsOpen = !stepsOpen">{{ $t('Ver etapas') }} <Icon name="chevron" :size="11" /></button>
            </template>
          </div>
          <ol v-if="stepsOpen" class="steps">
            <li v-for="s in steps" :key="s.id" :class="[s.status, { open: expanded === s.id }]">
              <button class="row" type="button" :aria-expanded="expanded === s.id" @click="toggleStep(s)">
                <span class="mark">
                  <span v-if="s.status === 'running'" class="spinner" />
                  <Icon v-else-if="s.status === 'completed'" name="check" :size="13" />
                  <Icon v-else-if="s.status === 'failed'" name="x" :size="13" />
                  <span v-else-if="s.status === 'skipped'" class="skip">–</span>
                </span>
                <span class="num">{{ s.index }}.</span>
                <span class="title ellipsis">{{ $t(s.title) }}</span>
                <span class="detail faint ellipsis">{{ s.detail }}</span>
                <span class="time mono faint">{{ stepTime(s) }}</span>
              </button>
              <ul v-if="s.subs.length && expanded === s.id" class="subs">
                <li v-for="(sub, i) in s.subs" :key="sub.id" :class="sub.status">
                  <span class="mark">
                    <span v-if="sub.status === 'running'" class="spinner" />
                    <Icon v-else-if="sub.status === 'completed'" name="check" :size="11" />
                    <Icon v-else name="x" :size="11" />
                  </span>
                  <span class="num">{{ s.index }}.{{ i + 1 }}</span>
                  <span class="title ellipsis">{{ sub.title }}</span>
                  <span class="detail faint mono">{{ sub.detail }}</span>
                </li>
              </ul>
              <div v-if="expanded === s.id" class="more">
                <div v-if="s.error" class="step-error">
                  <p class="err">{{ s.error }}</p>
                  <button type="button" class="ghost small" :title="$t('Copiar mensagem e log do erro')" @click="copyStepError(s)"><Icon name="clipboard" :size="13" /> {{ $t('Copiar erro') }}</button>
                </div>
                <p v-if="logLoading" class="faint"><span class="spinner" /> {{ $t('Carregando log…') }}</p>
                <pre v-else-if="logText" class="log mono">{{ logText }}</pre>
                <p v-else-if="s.phases.length" class="faint">{{ $t('Sem log para esta etapa.') }}</p>
                <p v-else class="faint">{{ $t('Etapa ainda não começou.') }}</p>
              </div>
            </li>
          </ol>
          <div class="tools">
            <button v-if="failed && !failureDismissed" type="button" class="ghost small icon" :disabled="busy !== ''" :title="$t('Limpar erro')" :aria-label="$t('Limpar erro')" @click="clearError"><Icon name="trash" :size="13" /></button>
            <button class="ghost small icon" :class="{ on: historyOpen }" :aria-expanded="historyOpen" :title="$t('Releases anteriores')" :aria-label="$t('Releases anteriores')" @click="historyOpen = !historyOpen"><Icon name="history" :size="13" /></button>
            <button v-if="!isScript" class="ghost small icon" :title="$t('Abrir o console no navegador')" :aria-label="$t('Abrir o console no navegador')" @click="api.deployOpenConsole(repoRoot)"><Icon name="external" :size="13" /></button>
            <button class="ghost small icon" :title="$t('Atualizar')" :aria-label="$t('Atualizar')" @click="refresh(); refreshLock()"><Icon name="refresh" :size="13" /></button>
          </div>
          <div v-if="historyOpen && !planning" class="history">
            <h6>{{ $t('Releases anteriores') }}</h6>
            <div v-for="r in history" :key="r.tag" class="hrow">
              <span class="mono">{{ r.tag }}</span>
              <span v-if="r.target" class="status target">{{ targetTitle(r.target) }}</span>
              <span class="status" :class="r.status">{{ $t(releaseStatusLabel(r.status)) }}</span>
              <span class="faint">{{ date(r.created_at) }}</span>
            </div>
            <p v-if="!history.length" class="faint msg">{{ $t('Nenhuma release neste computador.') }}</p>
          </div>
        </template>
      </template>
    </section>
  </div>
</template>

<style scoped>
.deploy-menu {
  position: relative;
  -webkit-app-region: no-drag;
  min-width: 0;
  --deploy-ink: #1d1a24;
  --deploy-approval: color-mix(in srgb, var(--mod) 60%, #ffb447);
  --deploy-error: color-mix(in srgb, var(--del) 72%, var(--text));
  --deploy-live: color-mix(in srgb, var(--accent) 65%, var(--text));
}
.deploy {
  height: 24px;
  padding: 0 8px;
  gap: 5px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 650;
  background: transparent;
  color: var(--muted);
}
.deploy.on { background: var(--hover); }
.deploy.live, .deploy.live:hover:not(:disabled) { color: var(--deploy-live); background: var(--accent-soft); border-color: transparent; }
.deploy.live .spinner { width: 10px; height: 10px; border-width: 1.5px; }
.deploy.approval { color: var(--deploy-ink); background: var(--deploy-approval); border-color: transparent; }
.deploy.failed, .deploy.failed:hover:not(:disabled) { color: var(--deploy-error); background: var(--del-bg); border-color: transparent; }
.deploy.notice { color: var(--text); }
.deploy:hover:not(:disabled) { filter: brightness(1.08); }
.pop {
  --deploy-width: min(376px, calc(100vw - 24px));
  --on-accent: var(--deploy-ink);
  position: fixed;
  top: calc(var(--titlebar) - 3px);
  left: clamp(12px, var(--deploy-trigger-left), calc(100vw - var(--deploy-width) - 12px));
  z-index: 40;
  width: var(--deploy-width);
  max-height: calc(100vh - var(--titlebar) - 12px);
  overflow: auto;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--panel);
  box-shadow: 0 12px 30px rgb(0 0 0 / 28%);
  font-size: 12px;
}
.close { position: absolute; top: 6px; right: 6px; width: 24px; height: 24px; color: var(--muted); }
.pop .primary:hover:not(:disabled) { background: color-mix(in srgb, var(--accent) 65%, var(--accent-strong)); }
.heading { margin: 0; font-size: 13px; line-height: 1.4; overflow-wrap: anywhere; }
.pop > .heading, .pop > .tagline, .pop > .msg:first-of-type, .summary > .tagline, .pop > [role='status'] { padding-right: 23px; }
.msg { margin: 0 0 8px; display: flex; gap: 8px; align-items: center; color: var(--muted); }
.err { color: var(--deploy-error); white-space: pre-wrap; overflow-wrap: anywhere; }
.console-off { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; margin: 0 24px 10px 0; }
.console-off p { margin: 0; }
.proposal { display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--panel-2); max-width: 100%; }
.proposal .mono { overflow-wrap: anywhere; }
.lockbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px; margin: 0 24px 8px 0; border-radius: 8px; background: var(--panel-2); }
.lockbar > svg { color: var(--mod); flex: none; }
.lockbar.stale { outline: 1px solid var(--mod); }
.lockbar.broken > svg { color: var(--deploy-error); }
.lockbar .txt { flex: 1 1 75%; min-width: 0; overflow-wrap: anywhere; }
.shared-lock { display: block; margin-top: 4px; font-size: 11px; color: var(--muted); }
.tagline { display: flex; align-items: center; gap: 6px; }
.tagline .heading { min-width: 0; }
.tagline .heading.err { user-select: text; }
.status { font-size: 11px; padding: 1px 6px; border-radius: 6px; background: var(--panel-2); color: var(--muted); }
.status.running, .status.validating { color: var(--deploy-live); background: var(--accent-soft); }
.status.failed { color: var(--deploy-error); }
.status.completed, .status.critical_passed { color: color-mix(in srgb, var(--add) 70%, var(--text)); }
.status.target { color: var(--text); }
.targets { display: flex; gap: 6px; flex-wrap: wrap; margin: 8px 0; }
.meta { margin: 3px 0 0; color: var(--muted); font-size: 11.5px; overflow-wrap: anywhere; }
.meta.err { color: var(--deploy-error); }
.success-icon { color: var(--add); }
.elapsed { margin-left: auto; color: var(--text); font-size: 11px; }
.progress { display: flex; height: 3px; margin: 10px 0; border-radius: 3px; overflow: hidden; background: var(--border); }
.progress > span { flex: 1; }
.progress > .completed { background: var(--add); }
.progress > .running { background: var(--accent); }
.progress > .failed { background: var(--del); }
.progress > .skipped { background: var(--muted); }
.image-progress { display: grid; gap: 8px; margin: 8px 0 12px; font-size: 12px; }
.image-progress section { display: grid; gap: 4px; padding: 8px 10px; border: 1px solid var(--border); border-radius: 6px; }
.image-activity { display: flex; align-items: center; gap: 6px; margin: 2px 0; color: var(--text); }
.image-activity .spinner { flex: none; width: 11px; height: 11px; }
.image-description { margin: 0 0 4px; color: var(--muted); line-height: 1.45; }
.image-progress-step { display: flex; justify-content: space-between; gap: 8px; }
.image-progress-step > :last-child, .image-progress-metrics { color: var(--muted); }
.image-progress-track { height: 4px; border-radius: 2px; overflow: hidden; background: var(--border); }
.image-progress-track > span { display: block; height: 100%; background: var(--accent); }
.planning-progress > span { flex: 0 0 42%; background: var(--accent); animation: plan-progress 1.6s ease-in-out infinite alternate; }
@keyframes plan-progress { to { transform: translateX(138%); } }
@media (prefers-reduced-motion: reduce) {
  .planning-progress > span, .deploy.live .spinner { animation: none; }
}
.console-notice { display: flex; align-items: center; justify-content: space-between; gap: 4px; margin: 10px 0 0; padding: 2px 4px 2px 8px; border-radius: 6px; background: var(--panel-2); color: var(--muted); font-size: 11px; }
.console-notice .retry { flex: none; padding: 0 6px; color: var(--text); text-decoration: underline; }
.failure-actions { display: flex; align-items: baseline; flex-wrap: wrap; justify-content: space-between; gap: 4px 8px; }
.copy-error { flex: none; gap: 4px; padding-inline: 6px; }
.failure-detail { margin: 8px 0 0; padding: 8px; max-height: 130px; overflow: auto; border-radius: 6px; background: var(--bg); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; font: 11px/1.4 var(--mono); user-select: text; }
.steps { list-style: none; margin: 2px 0 0; padding: 2px 0 0; position: relative; }
/* trilho vertical discreto, passando pelo centro dos marcadores (6px de padding + metade dos 22px) */
.steps > li { position: relative; }
.steps > li::before { content: ''; position: absolute; left: 16px; top: 0; bottom: 0; width: 2px; background: var(--border); opacity: 0.8; }
.steps > li:first-child::before { top: 16px; }
.steps > li:last-child::before { bottom: calc(100% - 16px); }
.row { position: relative; width: 100%; height: 32px; display: flex; align-items: center; gap: 8px; padding: 0 8px 0 6px; border: 0; background: transparent; text-align: left; font-weight: 400; border-radius: 8px; }
.row:hover { background: var(--hover); }
.mark { position: relative; z-index: 1; width: 22px; height: 22px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; flex: none; border: 2px solid var(--border); background: var(--panel); color: var(--faint); }
li.completed > .row .mark { border-color: var(--add); background: var(--add); color: var(--panel); }
li.failed > .row .mark { border-color: var(--del); background: var(--del); color: var(--panel); }
li.running > .row .mark { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
li.skipped > .row .mark { border-style: dashed; }
li.pending > .row .mark { background: var(--panel-2); }
li.pending > .row { color: var(--muted); }
.mark .spinner { width: 11px; height: 11px; border-width: 2px; }
.skip { font-size: 12px; line-height: 1; }
.num { color: var(--muted); flex: none; min-width: 22px; text-align: right; font-size: 12.5px; font-variant-numeric: tabular-nums; }
.title { font-weight: 600; font-size: 12.5px; flex: 1; min-width: 0; margin-left: -2px; }
li.pending .title { font-weight: 500; }
.detail { font-size: 11.5px; max-width: 46%; }
.time { font-size: 11px; min-width: 40px; text-align: right; flex: none; }
/* sub-etapas penduradas no trilho: ramificação horizontal até um marcador menor */
.subs { list-style: none; margin: 0 0 2px; padding: 0 0 0 40px; }
.subs li { position: relative; display: flex; align-items: center; gap: 8px; height: 24px; padding: 0 8px 0 0; font-size: 12px; }
.subs li::before { content: ''; position: absolute; left: -23px; top: 50%; width: 18px; height: 2px; background: var(--border); opacity: 0.8; }
.subs .mark { width: 16px; height: 16px; border-width: 1.5px; }
.subs li.completed .mark { border-color: var(--add); background: var(--add); color: var(--panel); }
.subs li.failed .mark { border-color: var(--del); background: var(--del); color: var(--panel); }
.subs li.running .mark { border-color: var(--accent); color: var(--accent); }
.subs .mark .spinner { width: 8px; height: 8px; }
.subs .num { min-width: 26px; font-size: 12px; }
.subs .title { font-size: 12px; font-weight: 500; }
.more { padding: 2px 8px 8px 40px; }
.more p { margin: 4px 0; }
.step-error { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.step-error .err { min-width: 0; user-select: text; }
.step-error button { flex: none; }
.log { margin: 4px 0 0; padding: 8px; max-height: 220px; overflow: auto; font-size: 11px; line-height: 1.4; background: var(--bg); border: 1px solid var(--border); border-radius: 8px; white-space: pre-wrap; word-break: break-word; user-select: text; }
.plan-details { padding: 6px 8px; border-radius: 6px; background: var(--panel-2); }
.reasons, .warnings { margin: 6px 0; padding-left: 16px; font-size: 11.5px; overflow-wrap: anywhere; }
.warnings { color: color-mix(in srgb, var(--mod) 55%, var(--text)); }
.auth { display: flex; align-items: center; gap: 6px; margin-top: 8px; }
.auth .code { flex: 1; min-width: 0; height: 31px; text-align: left; }
.code { width: 98px; height: 28px; font-size: 12px; letter-spacing: 0.09em; text-align: center; }
.code::placeholder { color: var(--muted); }
.approve-btn { height: 31px; padding-inline: 12px; color: var(--deploy-ink); background: var(--deploy-approval); border-color: var(--deploy-approval); font-weight: 650; }
.approve-btn:hover:not(:disabled), .deploy.approval:hover:not(:disabled) { background: color-mix(in srgb, var(--deploy-approval) 88%, white); }
.auth-off { margin-top: 8px; padding: 8px; border-radius: 6px; background: var(--panel-2); }
.auth-off p { display: flex; align-items: center; gap: 6px; margin: 0 0 6px; }
.auth-off svg { color: var(--mod); }
.check { display: flex; align-items: center; justify-content: space-between; gap: 8px; cursor: pointer; margin-top: 8px; }
.check .switch { appearance: none; position: relative; width: 28px; height: 16px; margin: 0; border: 1px solid var(--muted); border-radius: 10px; background: var(--panel-2); }
.check .switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 10px; height: 10px; border-radius: 50%; background: var(--muted); }
.check .switch:checked { background: var(--accent); border-color: var(--accent); }
.check .switch:checked::after { transform: translateX(12px); background: var(--deploy-ink); }
.check .switch:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.check .switch:disabled { opacity: 0.55; cursor: default; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: 8px; }
.actions .ghost { color: var(--muted); padding-inline: 5px; }
.disclosure svg { transform: rotate(90deg); }
.disclosure[aria-expanded='true'] svg { transform: rotate(-90deg); }
.actions .interrupt { color: var(--deploy-error); }
button.danger { color: var(--deploy-error); background: var(--del-bg); border-color: var(--deploy-error); }
.tools { display: flex; justify-content: flex-end; gap: 2px; margin-top: 6px; }
.tools .icon { width: 24px; height: 24px; color: var(--muted); }
.tools .icon.on { color: var(--deploy-live); background: var(--accent-soft); }
.spacer { flex: 1; }
.history { margin-top: 6px; }
h6 { margin: 8px 8px 4px; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
.hrow { display: flex; align-items: center; gap: 10px; padding: 4px 8px; font-size: 12px; }
.hrow .mono:first-child { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.pop .faint { color: var(--muted); }
</style>
