<script setup lang="ts">
import { interfaceLocale } from '../i18n'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { formatDuration, isLiveRelease } from '@shared/deploy'
import { deployOverviewRows } from '@shared/deployOverviewRows'
import { sharedLockStale } from '@shared/deploymentFeed'
import type { DeployStepView } from '@shared/deploy'
import { api, loadProject, refreshAllDeploys, setShowDeploys, state } from '../store'
import Icon from './Icon.vue'

const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | undefined
onMounted(() => { clock = setInterval(() => (now.value = Date.now()), 1000) })
onUnmounted(() => { if (clock) clearInterval(clock) })

const rows = computed(() => deployOverviewRows(state.deployOverview, state.deployShared, now.value))
const activeCount = computed(() => rows.value.filter((row) => row.active).length)
const failedCount = computed(() => rows.value.filter((row) => row.failed).length)
const filter = ref<'all' | 'active' | 'failed'>('all')
const visibleRows = computed(() => rows.value.filter((row) => filter.value === 'all' || (filter.value === 'active' ? row.active : row.failed)))
const selected = ref<string | null>(null)
watch(visibleRows, (list) => {
  if (!list.some((row) => row.id === selected.value)) selected.value = list[0]?.id ?? null
}, { immediate: true })
const selectedRow = computed(() => visibleRows.value.find((row) => row.id === selected.value) ?? null)
const recentRows = computed(() => visibleRows.value.filter((row) => row.id !== selected.value))
const initialOf = (name: string) => name.charAt(0).toUpperCase()
const since = (date?: string, seconds = false) => date ? new Date(date).toLocaleString(interfaceLocale.value, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: seconds ? '2-digit' : undefined }) : ''
const elapsed = (start?: string, end?: string, active = false) => {
  if (!start) return ''
  const from = Date.parse(start)
  const to = active ? now.value : Date.parse(end ?? '')
  return Number.isFinite(from) && Number.isFinite(to) && to >= from ? formatDuration(to - from) : ''
}
const stepDuration = (step: DeployStepView, active: boolean) => elapsed(step.startedAt, step.endedAt, step.status === 'running' && active) || '—'

const expandedStep = ref<string | null>(null)
const logText = ref('')
const logLoading = ref(false)
let logRequest = 0
function select(root: string) {
  selected.value = root
  expandedStep.value = null
}
async function toggleStep(root: string | null, tag: string, step: DeployStepView) {
  if (!root) return
  const key = `${root}\0${tag}\0${step.id}`
  expandedStep.value = expandedStep.value === key ? null : key
  logText.value = ''
  if (expandedStep.value !== key || !step.phases.length) return
  const request = ++logRequest
  logLoading.value = true
  try {
    const parts = await Promise.all(step.phases.map((phase) => api.deployLog(root, tag, phase).catch(() => '')))
    if (expandedStep.value === key && request === logRequest) logText.value = parts.filter(Boolean).join('\n\n').slice(-40_000)
  } finally {
    if (request === logRequest) logLoading.value = false
  }
}
async function openProject(root: string) {
  await loadProject(root)
  setShowDeploys(false)
}
</script>

<template>
  <aside class="deploy-overview" :aria-label="$t('Deploys dos projetos')">
    <header class="panel-head">
      <div class="heading"><strong>{{ $t('Deploys') }}</strong><span v-if="activeCount" class="heading-status"><i />{{ activeCount }} {{ $t('em execução') }}</span><span v-else-if="failedCount" class="heading-status failed"><i />{{ failedCount }} {{ $t('com falha') }}</span></div>
      <span class="spacer" />
      <button v-if="state.settings?.ovseerUrl" class="ghost icon small" :title="$t('Abrir registro compartilhado no Ovseer Web')" :aria-label="$t('Abrir registro compartilhado')" @click="api.openExternal(`${state.settings.ovseerUrl.replace(/\/+$/, '')}/deployments`)"><Icon name="external" :size="14" /></button>
      <button class="ghost icon small" :title="$t('Atualizar deploys')" :aria-label="$t('Atualizar deploys')" @click="refreshAllDeploys()"><Icon name="refresh" :size="14" /></button>
      <button class="ghost icon small" :title="$t('Fechar')" :aria-label="$t('Fechar deploys')" @click="setShowDeploys(false)"><Icon name="x" :size="14" /></button>
    </header>
    <div class="sharing" :class="{ live: state.deployShared.live }" role="status">
      <span v-if="state.deployShared.configured">{{ state.deployShared.live ? $t('● Workspace · Em tempo real') : $t('○ Registro compartilhado desconectado') }}</span>
      <span v-else>{{ $t('Conecte sua conta e selecione um workspace nas Configurações para acompanhar os deploys do time.') }}</span>
    </div>
    <p v-if="state.deployShared.error" class="panel-error">{{ state.deployShared.error }}</p>
    <div v-if="state.deployShared.locks.length" class="reservations">
      <div v-for="reservation in state.deployShared.locks" :key="reservation.id" class="reservation">
        <Icon name="lock" :size="13" />
        <div><strong>{{ reservation.projectName }} · {{ reservation.environment }}</strong><span>{{ reservation.publisherName }} · {{ reservation.machine }}</span><small>{{ sharedLockStale(reservation, state.deployShared, now) ? $t('Sem sinal recente; permanece bloqueado') : $t('Reserva de deploy ativa no Ovseer') }}</small></div>
      </div>
    </div>
    <div class="filters" role="group" :aria-label="$t('Filtrar deploys')">
      <button :class="{ on: filter === 'all' }" @click="filter = 'all'">{{ $t('Todos') }} <b>{{ rows.length }}</b></button>
      <button :class="{ on: filter === 'active' }" @click="filter = 'active'">{{ $t('Ativos') }} <b>{{ activeCount }}</b></button>
      <button :class="{ on: filter === 'failed' }" @click="filter = 'failed'">{{ $t('Falhas') }} <b>{{ failedCount }}</b></button>
    </div>
    <p v-if="state.deployOverviewError" class="panel-error">{{ state.deployOverviewError }}</p>
    <div class="scroll">
      <p v-if="!rows.length && !state.deployOverviewAt" class="empty faint">{{ $t('Consultando os deploys dos projetos…') }}</p>
      <p v-else-if="!rows.length" class="empty faint">{{ $t('Nenhum deploy local ou compartilhado registrado.') }}</p>
      <p v-else-if="!selectedRow" class="empty faint">{{ $t('Nenhum deploy nesta categoria.') }}</p>
      <template v-if="selectedRow">
        <article class="current-card" :class="selectedRow.tone">
          <div class="project-head">
            <span class="avatar">{{ initialOf(selectedRow.project) }}</span>
            <div class="project-info"><strong class="ellipsis" :title="selectedRow.root ?? selectedRow.project">{{ selectedRow.project }}</strong><span class="mono ellipsis" :title="selectedRow.release?.tag">{{ selectedRow.release?.tag ?? selectedRow.manifestName }}</span></div>
            <span class="badge" :class="selectedRow.tone">{{ $t(selectedRow.label) }}</span>
          </div>
          <div class="operator">
            <strong>{{ selectedRow.publisher || $t('Este computador') }}</strong>
            <span v-if="selectedRow.machine">{{ selectedRow.machine }}</span>
            <small v-if="selectedRow.shared && selectedRow.receivedAt">{{ $t('Último sinal:') }} {{ since(selectedRow.receivedAt, true) }}</small>
          </div>
          <div v-if="selectedRow.release" class="metadata">
            <span v-if="selectedRow.release.commit" class="metadata-item"><small>Commit</small><span class="mono">{{ selectedRow.release.commit.slice(0, 8) }}</span></span>
            <span v-if="selectedRow.release.created_at" class="metadata-item"><small>{{ $t('Início') }}</small><span>{{ since(selectedRow.release.created_at) }}</span></span>
            <span v-if="selectedRow.target" class="metadata-item target"><small>{{ $t('Alvo') }}</small><span class="ellipsis" :title="selectedRow.target">{{ selectedRow.target }}</span></span>
            <span v-if="elapsed(selectedRow.release.created_at, selectedRow.release.updated_at, selectedRow.active)" class="metadata-item duration"><small>{{ selectedRow.active ? $t('Decorrido') : isLiveRelease(selectedRow.release) ? $t('Último tempo registrado') : $t('Tempo total') }}</small><strong class="mono">{{ elapsed(selectedRow.release.created_at, selectedRow.release.updated_at, selectedRow.active) }}</strong></span>
          </div>
          <div v-if="selectedRow.release" class="progress-block">
            <div class="progress-label"><strong v-if="selectedRow.active">{{ $t('Etapa') }} {{ selectedRow.stage?.index ?? Math.min(selectedRow.done + 1, selectedRow.steps.length) }} {{ $t('de') }} {{ selectedRow.steps.length }} · {{ selectedRow.stage?.title ?? $t('Em andamento') }}</strong><strong v-else-if="selectedRow.failed">{{ $t('Falhou em') }} {{ selectedRow.failure?.title ?? $t('etapa não identificada') }}</strong><strong v-else>{{ $t(selectedRow.label) }}</strong><span>{{ selectedRow.done }}/{{ selectedRow.steps.length }} {{ $t('concluídas') }}</span></div>
            <div class="progress-track" :aria-label="$t('Progresso das etapas')"><span v-for="step in selectedRow.steps" :key="step.id" :class="step.status" /></div>
          </div>
          <p v-if="selectedRow.snapshot?.error" class="panel-error">{{ selectedRow.snapshot.error }}</p>
          <p v-if="selectedRow.snapshot?.console === 'stopped'" class="note">{{ $t('Abra o projeto para iniciar o console e consultar as releases.') }}</p>
          <p v-if="selectedRow.unknown" class="note">{{ $t('O último estado indicava execução, mas não há confirmação recente. O resultado do deploy ainda não foi confirmado.') }}</p>
          <p v-else-if="!selectedRow.shared && selectedRow.release && isLiveRelease(selectedRow.release) && !selectedRow.active" class="note">{{ $t('Nenhuma operação ativa registrada neste computador.') }}</p>
          <div v-if="selectedRow.release" class="steps-heading"><span>{{ selectedRow.unknown ? $t('Etapas · último estado recebido') : $t('Etapas') }}</span><span>{{ $t('Duração') }}</span></div>
          <ol v-if="selectedRow.release" class="steps">
            <li v-for="step in selectedRow.steps" :key="step.id" :class="[step.status, { open: expandedStep === `${selectedRow.root}\0${selectedRow.release.tag}\0${step.id}` }]">
              <button class="step" :disabled="!selectedRow.root || !step.phases.length && !step.subs.length" :aria-expanded="expandedStep === `${selectedRow.root}\0${selectedRow.release.tag}\0${step.id}`" @click="toggleStep(selectedRow.root, selectedRow.release.tag, step)">
                <span class="mark"><span v-if="step.status === 'running' && selectedRow.active" class="spinner" /><Icon v-else-if="step.status === 'completed'" name="check" :size="12" /><Icon v-else-if="step.status === 'failed'" name="x" :size="12" /><span v-else-if="step.status === 'skipped'">–</span><span v-else class="pending-dot" /></span>
                <span class="step-content">
                  <span class="step-heading"><span class="step-number">{{ step.index }}.</span><span class="step-title">{{ $t(step.title) }}</span></span>
                  <span class="step-detail">{{ step.detail || (step.status === 'completed' ? $t('Concluída') : step.status === 'failed' ? $t('Falhou') : step.status === 'running' ? selectedRow.active ? $t('Em andamento') : $t('Último estado: em andamento') : step.status === 'skipped' ? $t('Pulada') : $t('Pendente')) }}</span>
                </span>
                <span class="step-time mono" :title="step.startedAt ? step.endedAt ? $t('Duração registrada da etapa') : selectedRow.active &amp;&amp; step.status === 'running' ? $t('Tempo decorrido nesta etapa') : $t('Sem horário de término registrado') : $t('Etapa sem horário de início registrado')">{{ stepDuration(step, selectedRow.active) }}</span>
              </button>
              <ul v-if="step.subs.length && expandedStep === `${selectedRow.root}\0${selectedRow.release.tag}\0${step.id}`" class="subs">
                <li v-for="(sub, i) in step.subs" :key="sub.id" :class="sub.status">
                  <span class="sub-mark"><span v-if="sub.status === 'running'" class="spinner" /><Icon v-else-if="sub.status === 'completed'" name="check" :size="10" /><Icon v-else-if="sub.status === 'failed'" name="x" :size="10" /></span>
                  <span class="sub-number">{{ step.index }}.{{ i + 1 }}</span>
                  <span class="sub-title ellipsis">{{ sub.title }}</span>
                  <span class="sub-detail mono">{{ sub.detail }}</span>
                </li>
              </ul>
              <div v-if="step.phases.length && expandedStep === `${selectedRow.root}\0${selectedRow.release.tag}\0${step.id}`" class="step-log"><p v-if="step.error" class="failed-text">{{ step.error }}</p><p v-if="logLoading" class="faint">{{ $t('Carregando log…') }}</p><pre v-else-if="logText" class="mono">{{ logText }}</pre><p v-else class="faint">{{ $t('Sem log para esta etapa.') }}</p></div>
            </li>
          </ol>
          <p v-if="selectedRow.failed && selectedRow.failure" class="failure">{{ selectedRow.failure.detail }}</p>
          <div class="actions"><button v-if="selectedRow.root" class="ghost small" @click="openProject(selectedRow.root)">{{ $t('Abrir projeto para ações') }}</button><span v-else class="note">{{ $t('Deploy acompanhado pelo workspace. Ações e logs ficam no computador responsável.') }}</span></div>
        </article>
        <section v-if="recentRows.length" class="recent"><h3>{{ $t('Outros deploys') }}</h3><div class="recent-list"><button v-for="row in recentRows" :key="row.id" class="recent-row" @click="select(row.id)"><span class="avatar mini">{{ initialOf(row.project) }}</span><span class="recent-info"><strong class="ellipsis">{{ row.project }}</strong><small class="mono ellipsis">{{ row.release?.tag ?? row.manifestName }}</small><small v-if="row.publisher" class="ellipsis">{{ row.publisher }} · {{ row.machine }}</small></span><span class="recent-status" :class="row.tone">{{ $t(row.label) }}<small v-if="row.release?.created_at">{{ since(row.release.created_at) }}</small></span><Icon name="chevron" :size="13" /></button></div></section>
      </template>
    </div>
  </aside>
</template>

<style scoped>
.deploy-overview { height: 100%; display: flex; flex-direction: column; min-height: 0; background: var(--panel); }
.sharing { flex: none; padding: 10px 14px 0; font-size: 11px; line-height: 1.5; color: var(--muted); }
.sharing.live { color: var(--add); }
.reservations { flex: none; max-height: 160px; overflow: auto; margin: 10px 12px 0; border: 1px solid var(--border); border-radius: 8px; }
.reservation { display: flex; align-items: flex-start; gap: 8px; padding: 10px; font-size: 11px; line-height: 1.5; color: var(--muted); }
.reservation + .reservation { border-top: 1px solid var(--border); }
.reservation > div { display: flex; flex-direction: column; gap: 3px; min-width: 0; overflow-wrap: anywhere; }
.reservation strong { color: var(--text); font-weight: 600; }
.reservation small { font-size: 10px; }
.operator { display: flex; flex-wrap: wrap; gap: 5px 10px; padding: 0 14px 14px; font-size: 11px; line-height: 1.5; color: var(--muted); overflow-wrap: anywhere; }
.operator strong { color: var(--text); font-weight: 600; }
.operator small { flex-basis: 100%; font-size: 10px; }
.panel-head { min-height: 48px; padding: 0 14px; display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--border); flex: none; }
.heading { display: flex; align-items: center; gap: 8px; min-width: 0; }.heading strong { font-size: 13px; }.heading-status { display: inline-flex; align-items: center; gap: 5px; border-radius: 20px; padding: 3px 7px; background: var(--accent-soft); color: var(--accent); font-size: 10px; white-space: nowrap; }.heading-status i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }.heading-status.failed { background: color-mix(in srgb, var(--del) 14%, transparent); color: var(--del); }.spacer { flex: 1; }
.filters { display: flex; margin: 10px 12px 0; padding: 3px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); gap: 2px; }.filters button { flex: 1; border: 0; border-radius: 5px; padding: 6px 4px; color: var(--muted); background: transparent; font-size: 11px; cursor: pointer; }.filters button.on { background: var(--hover); color: var(--text); }.filters b { font-weight: 600; color: inherit; }
.scroll { min-height: 0; overflow: auto; padding: 12px; }.empty { margin: 18px 4px; font-size: 12px; }.panel-error { margin: 8px 12px; color: var(--del); font-size: 11px; overflow-wrap: anywhere; }
.current-card { border: 1px solid var(--border); border-radius: 10px; background: var(--bg); overflow: hidden; }.current-card.running { border-color: color-mix(in srgb, var(--accent) 25%, var(--border)); }.current-card.failed { border-color: color-mix(in srgb, var(--del) 25%, var(--border)); }
.project-head { display: flex; align-items: center; gap: 12px; padding: 16px 14px 14px; }
.avatar { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 8px; flex: none; background: var(--accent-soft); color: var(--accent); font-size: 12px; font-weight: 700; }
.avatar.mini { width: 27px; height: 27px; font-size: 11px; }
.project-info { display: flex; flex-direction: column; gap: 5px; flex: 1; min-width: 0; line-height: 1.5; }
.project-info strong { font-size: 13px; }
.project-info .mono { font-size: 10.5px; color: var(--muted); }
.badge { padding: 4px 7px; border-radius: 20px; color: var(--muted); background: var(--hover); font-size: 10px; font-weight: 600; white-space: nowrap; }
.badge.running { background: var(--accent-soft); color: var(--accent); }
.badge.failed { background: color-mix(in srgb, var(--del) 14%, transparent); color: var(--del); }
.badge.done { background: color-mix(in srgb, #39b86d 14%, transparent); color: #39b86d; }
.metadata { display: flex; flex-wrap: wrap; gap: 12px 20px; align-items: start; padding: 0 14px 16px; font-size: 11px; color: var(--text); }
.metadata-item { display: flex; flex-direction: column; gap: 4px; min-width: 0; line-height: 1.5; }
.metadata-item small { font-size: 10px; color: var(--muted); }
.metadata .target { max-width: 100%; }
.metadata .duration { margin-left: auto; text-align: right; }
.metadata .duration strong { font-size: 13px; font-weight: 600; }
.progress-block { margin: 0 14px 16px; padding: 12px; border: 1px solid var(--border); border-radius: 9px; background: var(--panel-2); }
.current-card.running .progress-block { border-color: color-mix(in srgb, var(--accent) 25%, var(--border)); }
.progress-label { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 6px 14px; font-size: 11px; line-height: 1.5; }
.progress-label strong { min-width: 0; font-size: 12px; font-weight: 650; }
.progress-label span { flex: none; color: var(--muted); }
.progress-track { display: flex; gap: 3px; margin-top: 10px; }
.progress-track span { height: 4px; flex: 1; border-radius: 3px; background: var(--border); }
.progress-track .completed { background: #39b86d; }
.progress-track .running { background: var(--accent); }
.progress-track .failed { background: var(--del); }
.note { margin: 0 12px 10px; font-size: 11px; color: var(--muted); }
.steps-heading { display: flex; justify-content: space-between; padding: 12px 18px 6px; border-top: 1px solid var(--border); color: var(--muted); font-size: 10px; font-weight: 600; }
.steps { list-style: none; padding: 4px 10px 12px; margin: 0; }
.steps > li { position: relative; }
.steps > li::before { content: ''; position: absolute; left: 17px; top: 0; bottom: 0; width: 2px; background: var(--border); }
.steps > li:first-child::before { top: 20px; }
.steps > li:last-child::before { bottom: calc(100% - 20px); }
.step { position: relative; display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; align-items: start; gap: 12px; width: 100%; height: auto; min-height: 54px; padding: 9px 8px; border: 0; border-radius: 7px; background: transparent; text-align: left; color: var(--text); white-space: normal; }
.step:disabled { opacity: 1; }
.step:not(:disabled) { cursor: pointer; }
.step:not(:disabled):hover { background: var(--hover); }
.steps > li.running > .step { background: var(--accent-soft); }
.steps > li.failed > .step { background: color-mix(in srgb, var(--del) 9%, transparent); }
.mark { position: relative; z-index: 1; width: 20px; height: 20px; margin-top: 1px; border-radius: 50%; display: grid; place-items: center; color: var(--muted); border: 1px solid var(--border); background: var(--bg); }
.steps > li.completed > .step .mark { background: var(--add); border-color: var(--add); color: #fff; }
.steps > li.running > .step .mark { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
.steps > li.failed > .step .mark { background: var(--del); border-color: var(--del); color: #fff; }
.pending-dot { width: 4px; height: 4px; border-radius: 50%; background: var(--muted); opacity: .5; }
.step-content { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.step-heading { display: flex; align-items: baseline; gap: 7px; line-height: 18px; }
.step-number { color: var(--muted); min-width: 15px; text-align: right; font-size: 11px; font-variant-numeric: tabular-nums; }
.step-title { min-width: 0; overflow-wrap: anywhere; font-size: 12px; font-weight: 600; }
.pending .step-title { color: var(--muted); font-weight: 500; }
.step-detail { min-width: 0; padding-left: 22px; color: var(--muted); font-size: 10.5px; line-height: 15px; overflow-wrap: anywhere; }
.steps > li.failed > .step .step-detail { color: var(--del); }
.steps > li.running > .step .step-detail { color: var(--accent); }
.step-time { min-width: 5ch; color: var(--muted); text-align: right; font-size: 11px; line-height: 18px; white-space: nowrap; }
.steps > li.running > .step .step-time { color: var(--text); }
.subs { margin: 0 8px 6px 16px; padding: 0 0 0 25px; border-left: 2px solid var(--border); list-style: none; }
.subs li { position: relative; display: flex; align-items: center; gap: 7px; min-height: 24px; padding-right: 4px; font-size: 11px; }
.subs li::before { content: ''; position: absolute; left: -25px; top: 50%; width: 19px; height: 2px; background: var(--border); }
.sub-mark { display: grid; place-items: center; width: 15px; height: 15px; border: 1px solid var(--border); border-radius: 50%; flex: none; color: var(--muted); background: var(--bg); }
.subs li.completed .sub-mark { color: #fff; border-color: var(--add); background: var(--add); }
.subs li.failed .sub-mark { color: #fff; border-color: var(--del); background: var(--del); }
.subs li.running .sub-mark { color: var(--accent); border-color: var(--accent); }
.sub-mark .spinner { width: 8px; height: 8px; border-width: 2px; }
.sub-number { min-width: 25px; color: var(--muted); font-variant-numeric: tabular-nums; }
.sub-title { min-width: 0; flex: 1; }
.sub-detail { color: var(--muted); white-space: nowrap; font-size: 10px; }
.step-log { margin: 3px 8px 8px 42px; padding: 7px 9px; border: 1px solid var(--border); border-radius: 7px; background: var(--panel-2); font-size: 10px; }
.step-log p { margin: 3px 0; overflow-wrap: anywhere; }
.step-log pre { max-height: 160px; overflow: auto; margin: 5px 0; padding: 7px; border-radius: 5px; background: var(--panel); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; font: 10px/1.4 var(--mono); user-select: text; }
.failed-text { color: var(--del); }
.failure { margin: 4px 12px 10px; padding: 8px; border-radius: 6px; background: color-mix(in srgb, var(--del) 9%, transparent); color: var(--text); font-size: 10px; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }.actions { display: flex; padding: 10px 12px 12px; border-top: 1px solid var(--border); }.actions button { flex: 1; justify-content: center; }
.recent { margin-top: 18px; }
.recent h3 { margin: 0 2px 8px; color: var(--muted); font-size: 10px; font-weight: 700; letter-spacing: .06em; }
.recent-list { border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
.recent-row { display: flex; align-items: center; justify-content: flex-start; gap: 12px; width: 100%; height: auto; min-height: 64px; padding: 12px; border: 0; border-bottom: 1px solid var(--border); background: var(--bg); color: var(--text); text-align: left; cursor: pointer; line-height: 1.5; }
.recent-row:last-child { border-bottom: 0; }
.recent-row:hover { background: var(--hover); }
.recent-info { display: flex; flex-direction: column; gap: 6px; flex: 1; min-width: 0; }
.recent-info strong { font-size: 12px; }
.recent-info small { color: var(--muted); font-size: 10px; }
.recent-status { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; color: var(--muted); font-size: 10.5px; white-space: nowrap; }
.recent-status.running { color: var(--accent); }
.recent-status.failed { color: var(--del); }
.recent-status.done { color: #39b86d; }
.recent-status small { color: var(--muted); font-size: 10px; }
</style>
