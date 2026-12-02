<script setup lang="ts">
import { t as translate } from '../i18n'
import { computed, reactive, ref, watch } from 'vue'
import {
  clockLabel, COMPRESSION_LABELS, estimatedFileBytes, EXPORT_COMPRESSION_LEVELS, EXPORT_CONFIG, exportPlan, parseExportOptions, sizeLabel,
  type RecordingSession, type RecordingState
} from '@shared/recording'
import { api, toast } from '../store'
import Icon from './Icon.vue'
import Modal from './Modal.vue'

/**
 * Exporta uma gravação de tela: velocidade, compactação e zoom automático nos cliques, como no ScreenRx. As
 * escolhas ficam guardadas para a próxima exportação.
 */
const props = defineProps<{ session: RecordingSession; state: RecordingState }>()
const emit = defineEmits<{ close: [] }>()

const PREFS = 'ovseer.recording.export'
function savedOptions() {
  try { return parseExportOptions(JSON.parse(localStorage.getItem(PREFS) ?? 'null')) } catch { return parseExportOptions(null) }
}
const options = reactive(savedOptions())
watch(options, () => localStorage.setItem(PREFS, JSON.stringify(options)))

const hasAudio = computed(() => props.session.microphone || props.session.systemAudio || props.session.narration.length > 0)
const plan = computed(() => exportPlan({ width: props.session.widthPx, height: props.session.heightPx }, props.session.durationMs, options))
const summary = computed(() => `${plan.value.width}×${plan.value.height} · ${plan.value.codec === 'hevc' ? 'HEVC' : 'H.264'} · ${clockLabel(plan.value.outputDurationMs)} · ≈ ${sizeLabel(estimatedFileBytes(plan.value, hasAudio.value))}`)
const speedLabel = (speed: number) => `${String(speed).replace('.', ',')}×`
const maxLevel = EXPORT_COMPRESSION_LEVELS.length - 1

const running = computed(() => props.state.exporting?.id === props.session.id)
/** Outra gravação sendo exportada: só uma por vez */
const busyElsewhere = computed(() => !!props.state.exporting && !running.value)
const percent = computed(() => Math.round((props.state.exporting?.fraction ?? 0) * 100))
const starting = ref(false)
const done = ref<{ path: string; sizeBytes: number } | null>(null)
const error = ref('')
const cleanErr = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

async function run() {
  if (starting.value || props.state.exporting) return
  starting.value = true
  error.value = ''
  done.value = null
  try {
    // o processo principal pergunta onde salvar; null quando o usuário desiste
    done.value = await api.recordingExport(props.session.id, { ...options })
    if (done.value) toast(translate('Vídeo exportado.'))
  } catch (e) {
    const message = cleanErr(e)
    if (message !== 'Exportação cancelada.') error.value = message
  } finally {
    starting.value = false
  }
}
function close() {
  if (running.value) return
  emit('close')
}
</script>

<template>
  <Modal :title="$t('Exportar gravação')" :width="480" show-close @close="close">
    <p class="what"><strong class="ellipsis">{{ session.label }}</strong><small class="faint">{{ clockLabel(session.durationMs) }} · {{ session.widthPx }}×{{ session.heightPx }}</small></p>

    <div class="group">
      <span class="label">{{ $t('Velocidade') }}</span>
      <div class="chips" role="radiogroup" :aria-label="$t('Velocidade de exportação')">
        <button v-for="speed in EXPORT_CONFIG.speeds" :key="speed" type="button" role="radio" class="chip" :class="{ on: speed === options.speed }" :aria-checked="speed === options.speed" :disabled="running" @click="options.speed = speed">{{ speedLabel(speed) }}</button>
      </div>
    </div>

    <div class="group">
      <span class="label">{{ $t('Compactação') }} <strong>{{ $t(COMPRESSION_LABELS[options.compression].label) }}</strong></span>
      <input v-model.number="options.compression" type="range" min="0" :max="maxLevel" step="1" :aria-label="$t('Compactação')" :disabled="running" />
      <small class="faint hint">{{ $t(COMPRESSION_LABELS[options.compression].hint) }}</small>
    </div>

    <label class="zoom" :class="{ off: !session.clicks }">
      <input v-model="options.zoom" type="checkbox" :disabled="running || !session.clicks" />
      <span>
        {{ $t('Zoom automático nos cliques') }}
        <small class="faint">{{ session.clicks ? $t('A imagem aproxima onde houve clique ({value1} nesta gravação).', { value1: (session.clicks) }) : $t('Nenhum clique foi registrado nesta gravação.') }}</small>
      </span>
    </label>

    <p class="summary"><Icon name="video" :size="13" /> {{ summary }}</p>

    <div v-if="running" class="progress" role="progressbar" :aria-valuenow="percent" aria-valuemin="0" aria-valuemax="100">
      <span class="track"><span class="fill" :style="{ width: `${percent}%` }" /></span>
      <small>{{ percent }}%</small>
    </div>
    <p v-else-if="done" class="done">
      <Icon name="check" :size="14" />
      <span class="ellipsis" :title="done.path">{{ done.path.split('/').pop() }} · {{ sizeLabel(done.sizeBytes) }}</span>
      <button type="button" class="ghost" @click="api.recordingRevealFile(done.path)">{{ $t('Mostrar no Finder') }}</button>
    </p>
    <p v-else-if="error" class="error">{{ error }}</p>
    <p v-else-if="busyElsewhere" class="faint note">{{ $t('Outra gravação está sendo exportada.') }}</p>

    <template #footer>
      <button v-if="running" type="button" @click="api.recordingCancelExport()">{{ $t('Cancelar exportação') }}</button>
      <template v-else>
        <button type="button" @click="close">{{ $t('Fechar') }}</button>
        <button type="button" class="primary" :disabled="starting || busyElsewhere" @click="run">{{ done ? $t('Exportar de novo…') : $t('Exportar…') }}</button>
      </template>
    </template>
  </Modal>
</template>

<style scoped>
.what { display: flex; align-items: baseline; gap: 10px; margin: 0; min-width: 0; }
.what strong { min-width: 0; font-size: 13px; }
.what small { flex: none; font-size: 11.5px; }
.group { display: flex; flex-direction: column; gap: 6px; }
.label { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: var(--faint); }
.label strong { margin-left: 6px; color: var(--text); text-transform: none; letter-spacing: 0; font-size: 12.5px; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { height: 28px; min-width: 52px; padding: 0 10px; border-radius: 8px; font-size: 12.5px; font-family: var(--mono); background: var(--panel-2); border-color: var(--border); color: var(--muted); }
.chip:hover:not(:disabled) { color: var(--text); }
.chip.on { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); font-weight: 600; }
input[type='range'] { width: 100%; accent-color: var(--accent); margin: 0; }
.hint { font-size: 11.5px; line-height: 1.4; min-height: 32px; }
.zoom { display: flex; align-items: flex-start; gap: 9px; font-size: 12.5px; cursor: pointer; }
.zoom.off { cursor: default; color: var(--muted); }
.zoom input { margin-top: 2px; }
.zoom span { display: flex; flex-direction: column; gap: 2px; }
.zoom small { font-size: 11.5px; }
.summary { display: flex; align-items: center; gap: 7px; margin: 0; padding: 8px 10px; border-radius: 8px; background: var(--panel-2); font-family: var(--mono); font-size: 11.5px; color: var(--muted); }
.progress { display: flex; align-items: center; gap: 10px; }
.track { flex: 1; height: 6px; border-radius: 6px; background: var(--panel-2); overflow: hidden; }
.fill { display: block; height: 100%; border-radius: 6px; background: var(--accent); transition: width 0.2s linear; }
.progress small { width: 34px; text-align: right; font-family: var(--mono); font-size: 11.5px; color: var(--muted); }
.done { display: flex; align-items: center; gap: 8px; margin: 0; min-width: 0; font-size: 12.5px; color: var(--add); }
.done span { flex: 1; min-width: 0; color: var(--text); }
.done button { flex: none; height: 26px; padding: 0 8px; font-size: 12px; }
.error { margin: 0; font-size: 12.5px; color: var(--del); }
.note { margin: 0; font-size: 12px; }
</style>
