<script setup lang="ts">
import { interfaceLocale, t as translate } from '../i18n'
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { clockLabel, IDLE_RECORDING, recordingElapsedMs, type NarrationLanguage, type RecordingSession, type RecordingSource, type RecordingSources, type RecordingState } from '@shared/recording'
import { api, toast } from '../store'
import Icon from './Icon.vue'
import NarrationVoiceDialog from './NarrationVoiceDialog.vue'
import RecordExportDialog from './RecordExportDialog.vue'

/**
 * Gravar a tela, na barra do topo. Parado: um menu com o que gravar (uma tela ou a janela de outro aplicativo, cada
 * uma com a miniatura do que mostra agora; as janelas do Ovseer nunca entram na gravação), o microfone, o áudio do
 * sistema e as gravações recentes. Gravando: o tempo, que para a gravação com um clique (o mesmo controle fica na barra de menus do Mac,
 * para parar de qualquer aplicativo). Ao parar, abre a exportação da gravação recém-feita.
 * Um agente também pode gravar pela API local; o estado aqui acompanha do mesmo jeito.
 */
const available = ref(false)
const state = ref<RecordingState>({ ...IDLE_RECORDING })
const open = ref(false)
const root = ref<HTMLElement>()
const now = ref(Date.now())
const live = computed(() => state.value.status === 'recording' || state.value.status === 'paused' || state.value.status === 'stopping')
const time = computed(() => clockLabel(recordingElapsedMs(state.value, now.value)))
let ticker: ReturnType<typeof setInterval> | undefined
watch(live, (on) => {
  clearInterval(ticker)
  if (on) ticker = setInterval(() => (now.value = Date.now()), 500)
}, { immediate: true })

// ---------- o que gravar ----------
const PREFS = 'ovseer.recording.prefs'
/** `microphoneId` vazio: o microfone padrão do sistema */
function savedPrefs(): { microphone: boolean; microphoneId: string; systemAudio: boolean } {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Record<string, unknown>
    return { microphone: p.microphone === true, microphoneId: typeof p.microphoneId === 'string' ? p.microphoneId : '', systemAudio: p.systemAudio === true }
  } catch { return { microphone: false, microphoneId: '', systemAudio: false } }
}
const prefs = reactive(savedPrefs())
watch(prefs, () => localStorage.setItem(PREFS, JSON.stringify(prefs)))

const sources = ref<RecordingSources | null>(null)
const loading = ref(false)
const problem = ref('')
/** "display:1" ou "window:123"; vazio enquanto as fontes carregam */
const sourceKey = ref('')
const cleanErr = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const permissionProblem = computed(() => problem.value.includes('Ajustes do Sistema'))

function applySources(list: RecordingSources) {
  sources.value = list
  const keys = [...list.displays.map((d) => `display:${d.displayId}`), ...list.windows.map((w) => `window:${w.windowId}`)]
  if (!keys.includes(sourceKey.value)) {
    const main = list.displays.find((d) => d.isMain) ?? list.displays[0]
    sourceKey.value = main ? `display:${main.displayId}` : keys[0] ?? ''
  }
  // um microfone escolhido antes e que não está mais ligado: volta ao padrão do sistema
  if (prefs.microphoneId && !list.microphones.some((m) => m.id === prefs.microphoneId)) prefs.microphoneId = ''
}
let loadId = 0
async function loadSources() {
  const id = ++loadId
  loading.value = true
  problem.value = ''
  try {
    // os nomes chegam na hora; as miniaturas levam alguns décimos de segundo a mais e entram em seguida
    applySources(await api.recordingSources())
    const withThumbnails = await api.recordingSources(true)
    if (id === loadId && open.value) applySources(withThumbnails)
  } catch (e) {
    if (id !== loadId) return
    if (!sources.value) problem.value = cleanErr(e)
  } finally {
    if (id === loadId) loading.value = false
  }
}
const defaultMicrophone = computed(() => sources.value?.microphones.find((m) => m.isDefault)?.name ?? '')

const recent = ref<RecordingSession[]>([])
const loadRecent = async () => { recent.value = (await api.recordingList().catch(() => [])).slice(0, 5) }

function toggle() {
  open.value = !open.value
  if (!open.value) return
  sources.value = null
  void loadSources()
  void loadRecent()
}

// ---------- gravar ----------
const busy = ref(false)
async function start() {
  if (busy.value || !sourceKey.value) return
  const [kind, raw] = sourceKey.value.split(':')
  const id = Number(raw)
  const source: RecordingSource = kind === 'window' ? { kind: 'window', windowId: id } : { kind: 'display', displayId: id }
  busy.value = true
  problem.value = ''
  try {
    state.value = await api.recordingStart({ source, microphone: prefs.microphone, microphoneId: prefs.microphoneId || null, systemAudio: prefs.systemAudio })
    open.value = false
  } catch (e) {
    problem.value = cleanErr(e)
  } finally {
    busy.value = false
  }
}
async function stop() {
  if (busy.value || state.value.status === 'stopping') return
  busy.value = true
  try {
    // a exportação abre pelo aviso de fim (onRecordingFinished), o mesmo caminho de quem para pela barra de menus
    await api.recordingStop()
  } catch (e) {
    toast(cleanErr(e))
  } finally {
    busy.value = false
  }
}
async function togglePause() {
  if (busy.value) return
  busy.value = true
  try {
    state.value = state.value.status === 'paused' ? await api.recordingResume() : await api.recordingPause()
  } catch (e) {
    toast(cleanErr(e))
  } finally {
    busy.value = false
  }
}

// ---------- gravações recentes e exportação ----------
const exportTarget = ref<RecordingSession | null>(null)
/** Idioma cuja voz um agente pediu e que ainda falta instalar: o pedido de download é feito ao usuário */
const voiceNeeded = ref<NarrationLanguage | null>(null)
function exportOf(session: RecordingSession) {
  open.value = false
  exportTarget.value = session
}
async function remove(session: RecordingSession) {
  try {
    await api.recordingDelete(session.id)
    recent.value = recent.value.filter((s) => s.id !== session.id)
    toast(translate('Gravação movida para o Lixo.'))
  } catch (e) {
    toast(cleanErr(e))
  }
}
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
function whenLabel(iso: string): string {
  const d = new Date(iso)
  const hour = d.toLocaleTimeString(interfaceLocale.value, { hour: '2-digit', minute: '2-digit' })
  return sameDay(d, new Date()) ? `hoje ${hour}` : `${d.toLocaleDateString(interfaceLocale.value, { day: '2-digit', month: '2-digit' })} ${hour}`
}

const onDoc = (e: MouseEvent) => {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false
}
const offs: (() => void)[] = []
onMounted(async () => {
  document.addEventListener('mousedown', onDoc)
  available.value = await api.recordingAvailable().catch(() => false)
  if (!available.value) return
  state.value = await api.recordingState().catch(() => state.value)
  offs.push(api.onRecordingChanged((s) => {
    state.value = s
    now.value = Date.now()
  }))
  offs.push(api.onRecordingFinished(({ session, by, notice }) => {
    if (notice) toast(notice)
    // quem gravou pela API (um agente) cuida da própria exportação; aqui só abre para o usuário
    if (by === 'user') exportTarget.value = session
  }))
  offs.push(api.onRecordingError((message) => toast(message)))
  offs.push(api.onRecordingVoiceNeeded((language) => (voiceNeeded.value = language)))
})
onUnmounted(() => {
  document.removeEventListener('mousedown', onDoc)
  clearInterval(ticker)
  offs.forEach((f) => f())
})
</script>

<template>
  <div v-if="available" ref="root" class="rec nodrag">
    <span v-if="live" class="live" :class="state.status">
      <button type="button" class="pill" :disabled="state.status === 'stopping'" :title="$t('Parar a gravação{value1}{value2}', { value1: (state.label ? ` de ${state.label}` : ''), value2: (state.by === 'agent' ? ' (iniciada por um agente)' : '') })" @click="stop">
        <span v-if="state.status === 'stopping'" class="spinner" />
        <span v-else class="led" />
        <span class="time">{{ time }}</span>
        <Icon name="stop" :size="11" />
      </button>
      <button type="button" class="ghost icon side" :disabled="state.status === 'stopping'" :title="state.status === 'paused' ? $t('Retomar a gravação') : $t('Pausar a gravação')" @click="togglePause">
        <Icon :name="state.status === 'paused' ? 'play' : 'pause'" :size="13" />
      </button>
    </span>
    <button v-else type="button" class="ghost icon" :class="{ on: open }" :aria-expanded="open" :title="$t('Gravar a tela')" @click="toggle"><Icon name="video" /></button>

    <div v-if="open && !live" class="menu">
      <div class="head"><strong>{{ $t('Gravar tela') }}</strong><span v-if="loading" class="spinner" /></div>
      <div v-if="problem" class="problem">
        <p>{{ problem }}</p>
        <span class="problem-actions">
          <button v-if="permissionProblem" type="button" @click="api.recordingOpenPermissionSettings()">{{ $t('Abrir Ajustes') }}</button>
          <button type="button" class="ghost" @click="loadSources">{{ $t('Tentar de novo') }}</button>
        </span>
      </div>
      <template v-if="sources">
        <div class="pick" role="radiogroup" :aria-label="$t('O que gravar')">
          <h6 class="sec first">{{ $t('Tela inteira') }}</h6>
          <div class="displays">
            <button v-for="d in sources.displays" :key="d.displayId" type="button" role="radio" class="display" :class="{ on: sourceKey === `display:${d.displayId}` }" :aria-checked="sourceKey === `display:${d.displayId}`" :disabled="busy" :title="`${d.name} · ${d.detail}`" @click="sourceKey = `display:${d.displayId}`">
              <span class="thumb"><img v-if="d.thumbnail" :src="d.thumbnail" alt="" draggable="false" /></span>
              <span class="display-name ellipsis">{{ d.name }}</span>
              <small class="faint">{{ d.detail }}</small>
            </button>
          </div>
          <template v-if="sources.windows.length">
            <h6 class="sec">{{ $t('Uma janela') }}</h6>
            <div class="windows">
              <button v-for="w in sources.windows" :key="w.windowId" type="button" role="radio" class="window" :class="{ on: sourceKey === `window:${w.windowId}` }" :aria-checked="sourceKey === `window:${w.windowId}`" :disabled="busy" :title="`${w.appName} — ${w.title}`" @click="sourceKey = `window:${w.windowId}`">
                <span class="thumb"><img v-if="w.thumbnail" :src="w.thumbnail" alt="" draggable="false" /></span>
                <span class="window-text"><strong class="ellipsis">{{ w.title }}</strong><small class="faint ellipsis">{{ w.appName }}</small></span>
              </button>
            </div>
          </template>
        </div>
        <div class="audio">
          <label class="check"><input v-model="prefs.microphone" type="checkbox" :disabled="busy" /> {{ $t('Microfone') }}</label>
          <select v-if="prefs.microphone && sources.microphones.length" v-model="prefs.microphoneId" class="mic" :aria-label="$t('Qual microfone')" :disabled="busy">
            <option value="">{{ $t('Padrão do sistema') }}{{ defaultMicrophone ? ` (${defaultMicrophone})` : '' }}</option>
            <option v-for="m in sources.microphones" :key="m.id" :value="m.id">{{ m.name }}</option>
          </select>
          <small v-else-if="prefs.microphone" class="faint mic-none">{{ $t('nenhum microfone encontrado') }}</small>
        </div>
        <label class="check"><input v-model="prefs.systemAudio" type="checkbox" :disabled="busy" /> {{ $t('Áudio do sistema') }}</label>
        <button type="button" class="primary start" :disabled="busy || !sourceKey || state.status === 'starting'" @click="start">
          <span v-if="busy || state.status === 'starting'" class="spinner" />
          <span v-else class="led" />
          {{ $t('Iniciar gravação') }}
        </button>
        <small class="faint tip">{{ $t('O Ovseer não aparece no vídeo. Para parar, clique no tempo aqui ou na barra de menus do Mac.') }}</small>
      </template>
      <template v-if="recent.length">
        <h6 class="sec">{{ $t('Recentes') }}</h6>
        <div v-for="s in recent" :key="s.id" class="row">
          <span class="name ellipsis" :title="s.label">{{ s.label }}</span>
          <small class="meta faint">{{ clockLabel(s.durationMs) }} · {{ whenLabel(s.createdAt) }}</small>
          <button type="button" class="ghost icon small" :title="$t('Exportar (velocidade, compactação, zoom)')" @click="exportOf(s)"><Icon name="external" :size="12" /></button>
          <button type="button" class="ghost icon small" :title="$t('Mostrar no Finder')" @click="api.recordingReveal(s.id)"><Icon name="folder" :size="12" /></button>
          <button type="button" class="ghost icon small" :title="$t('Mover para o Lixo')" @click="remove(s)"><Icon name="trash" :size="12" /></button>
        </div>
      </template>
    </div>

    <!-- fora da barra do topo: ela arrasta a janela, e um diálogo ali dentro não receberia os cliques -->
    <Teleport to="body">
      <RecordExportDialog v-if="exportTarget" :session="exportTarget" :state="state" @close="exportTarget = null" />
      <NarrationVoiceDialog v-if="voiceNeeded" :key="voiceNeeded" :language="voiceNeeded" @close="voiceNeeded = null" />
    </Teleport>
  </div>
</template>

<style scoped>
.rec { position: relative; flex: none; display: flex; align-items: center; }
.nodrag, button, select, label { -webkit-app-region: no-drag; }
.icon.on { color: var(--accent); background: var(--accent-soft); }
/* gravando: o tempo é o botão de parar */
.live { display: inline-flex; align-items: center; gap: 2px; }
.pill {
  display: inline-flex; align-items: center; gap: 7px; height: 26px; padding: 0 9px; border-radius: 999px;
  border-color: color-mix(in srgb, var(--del) 45%, var(--border)); background: color-mix(in srgb, var(--del) 12%, transparent);
  color: color-mix(in srgb, var(--del) 70%, var(--text)); font-size: 12px;
}
.pill:hover:not(:disabled) { background: color-mix(in srgb, var(--del) 22%, transparent); }
.time { font-family: var(--mono); font-weight: 600; font-variant-numeric: tabular-nums; }
.led { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--del); }
.live.recording .led { animation: rec-blink 1.4s ease-in-out infinite; }
.live.paused .pill { border-color: var(--border); background: var(--panel-2); color: var(--muted); }
.live.paused .led { background: var(--faint); }
.side { width: 26px; height: 26px; color: var(--muted); }
@keyframes rec-blink { 50% { opacity: 0.35; } }
@media (prefers-reduced-motion: reduce) { .led { animation: none !important; } }
.menu {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 40; width: 360px; padding: 6px;
  background: var(--panel); border: 1px solid var(--border); border-radius: 12px; box-shadow: 0 16px 48px rgba(0, 0, 0, 0.35);
  display: flex; flex-direction: column; gap: 2px; animation: drop 0.12s ease-out;
}
@keyframes drop { from { opacity: 0; transform: translateY(-4px); } }
.head { display: flex; align-items: center; justify-content: space-between; padding: 4px 10px 6px; border-bottom: 1px solid var(--border); margin-bottom: 4px; min-height: 22px; }
.head strong { font-size: 13px; }
.problem { display: flex; flex-direction: column; gap: 8px; margin: 2px 4px 6px; padding: 9px 10px; border-radius: 8px; background: color-mix(in srgb, var(--del) 9%, transparent); }
.problem p { margin: 0; font-size: 12px; line-height: 1.45; }
.problem-actions { display: flex; gap: 6px; }
.problem-actions button { height: 26px; padding: 0 9px; font-size: 12px; }
.sec { font-size: 10.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: var(--faint); }
/* o que gravar: cada tela e cada janela com a miniatura do que mostra agora */
.pick { display: flex; flex-direction: column; margin-bottom: 4px; }
.displays { display: grid; grid-template-columns: repeat(auto-fill, minmax(100px, 1fr)); gap: 6px; padding: 2px 6px; }
.display, .window { background: transparent; border: 1px solid transparent; border-radius: 8px; color: var(--text); text-align: left; min-width: 0; }
.display { display: flex; flex-direction: column; align-items: stretch; justify-content: flex-start; gap: 2px; height: auto; padding: 5px; border-color: var(--border); }
.display:hover:not(:disabled), .window:hover:not(:disabled) { background: var(--hover); }
.display.on, .window.on { border-color: var(--accent); background: var(--accent-soft); }
.thumb { display: grid; place-items: center; overflow: hidden; border-radius: 5px; background: var(--panel-2); flex: none; }
.thumb img { display: block; width: 100%; height: 100%; object-fit: contain; }
.display .thumb { height: 52px; margin-bottom: 3px; }
.display-name { font-size: 12px; font-weight: 600; }
.display small { font-size: 10.5px; line-height: 1.3; white-space: normal; }
.windows { display: flex; flex-direction: column; gap: 1px; max-height: 196px; overflow: auto; padding: 0 6px; }
.window { display: flex; align-items: center; justify-content: flex-start; gap: 9px; height: 38px; padding: 0 6px; flex: none; }
.window .thumb { width: 48px; height: 30px; }
.window-text { display: flex; flex-direction: column; min-width: 0; }
.window-text strong { font-size: 12px; font-weight: 600; }
.window-text small { font-size: 10.5px; }
.audio { display: flex; align-items: center; gap: 6px; min-height: 28px; padding-right: 10px; }
.audio .check { flex: none; }
.mic { flex: 1; min-width: 0; height: 26px; padding-top: 0; padding-bottom: 0; font-size: 12px; }
.mic-none { font-size: 11.5px; }
.check { display: flex; align-items: center; gap: 8px; height: 26px; padding: 0 10px; font-size: 12.5px; cursor: pointer; }
.start { display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 32px; margin: 6px 10px 2px; font-size: 12.5px; font-weight: 600; }
.start .led { background: currentColor; }
.tip { margin: 2px 10px 6px; font-size: 11px; line-height: 1.4; }
.sec { margin: 6px 10px 4px; padding-top: 8px; border-top: 1px solid var(--border); }
.sec.first { margin-top: 0; padding-top: 2px; border-top: 0; }
.row { display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 4px 0 10px; border-radius: 7px; min-width: 0; }
.row:hover { background: var(--hover); }
.name { font-size: 12.5px; font-weight: 600; flex: 1 1 auto; min-width: 40px; }
.meta { flex: none; font-size: 11px; }
.small { width: 22px; height: 22px; color: var(--muted); flex: none; }
.small:hover { color: var(--text); }
</style>
