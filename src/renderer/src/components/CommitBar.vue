<script setup lang="ts">
import { count } from '../i18n'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { analyze, cancelAnalysis, commit, generateMessage, hasPlan, ovseerReady, reviewWithAi, setMessage, state } from '../store'
import PrStatus from './PrStatus.vue'
import TaskPicker from './TaskPicker.vue'
import Icon from './Icon.vue'
import GitSyncActions from './GitSyncActions.vue'

const emit = defineEmits<{ feature: []; pull: []; publish: [] }>()

const nSelected = computed(() => state.selected.size)

// a caixa cresce com o texto (até um limite; depois rola)
const box = ref<HTMLTextAreaElement>()
function fit() {
  const el = box.value
  if (!el) return
  el.style.height = 'auto'
  const max = Math.round(window.innerHeight * 0.35)
  el.style.height = `${Math.min(el.scrollHeight + 2, max)}px`
  el.style.overflowY = el.scrollHeight + 2 > max ? 'auto' : 'hidden'
}
watch(() => state.message, () => nextTick(fit))
onMounted(fit)
const canCommit = computed(() => nSelected.value > 0 && state.message.trim() !== '' && !state.busy)
const mod = window.ovseer.platform === 'darwin' ? '⌘' : 'Ctrl'

// análise detalhada: cronômetro na dica enquanto roda; clique cancela
const elapsed = ref(0)
let tick: ReturnType<typeof setInterval> | undefined
watch(
  () => state.busy === 'analyze',
  (on) => {
    clearInterval(tick)
    elapsed.value = 0
    if (on) tick = setInterval(() => (elapsed.value = Math.round((Date.now() - state.analyzeStartedAt) / 1000)), 500)
  }
)
onUnmounted(() => clearInterval(tick))
const nFiles = computed(() => state.repo?.files.length ?? 0)
const detailedTitle = computed(() =>
  state.busy === 'analyze'
    ? `Analisando… ${elapsed.value}s · clique para cancelar`
    : hasPlan.value
      ? `Análise detalhada: pedir à IA uma nova separação das alterações em versões (${mod}+I)`
      : `Análise detalhada: a IA organiza suas alterações em versões separadas por assunto (${mod}+I)`
)
function detailed() {
  if (state.busy === 'analyze') cancelAnalysis()
  else analyze(hasPlan.value)
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault()
    if (canCommit.value) commit()
  }
}
</script>

<template>
  <footer class="bar">
    <div class="msg">
      <label for="commit-msg">{{ $t('O que você fez?') }}</label>
      <div class="msg-box">
      <textarea
        id="commit-msg"
        ref="box"
        :value="state.message"
        rows="2"
        spellcheck="false"
        :placeholder="nSelected ? $t('Descreva as alterações… (ou use a IA ao lado)') : $t('Marque os arquivos que quer salvar')"
        @input="setMessage(($event.target as HTMLTextAreaElement).value)"
        @keydown="onKey"
      />
      <div class="ai-btns">
        <button
          class="ghost icon ai-msg"
          :disabled="(!!state.busy && state.busy !== 'message') || !nSelected"
          :title="state.busy === 'message' ? $t('Escrevendo… clique para cancelar') : $t('Análise rápida: a IA escreve a descrição para {value1} {value2}', { value1: (nSelected === 1 ? 'o' : 'os'), value2: (count(nSelected, 'arquivo marcado', 'arquivos marcados')) })"
          @click="generateMessage"
        >
          <span v-if="state.busy === 'message'" class="spinner" />
          <Icon v-else name="zap" :size="16" />
        </button>
        <button
          class="ghost icon ai-msg"
          :disabled="(!!state.busy && state.busy !== 'analyze') || !nFiles || !!state.repo?.operation"
          :title="detailedTitle"
          @click="detailed"
        >
          <span v-if="state.busy === 'analyze'" class="spinner" />
          <Icon v-else name="layers" :size="16" />
        </button>
      </div>
      </div>
    </div>
    <div class="actions">
      <span v-if="state.repo?.operation" class="op-hint muted">
        {{ $t('Resolva a faixa acima (juntar versões) para voltar a salvar.') }}
      </span>
      <template v-else>
      <TaskPicker v-if="ovseerReady" v-model="state.commitTaskId" up />
      <button
        class="ghost review"
        :disabled="!nSelected || !!state.busy"
        :title="$t('A IA revisa as alterações marcadas e aponta possíveis problemas antes de salvar')"
        @click="reviewWithAi"
      >
        <Icon name="sparkles" :size="14" /> {{ $t('Revisar') }}
      </button>
      </template>
      <span class="gap" />
      <PrStatus />
      <button
        v-if="nSelected && !state.repo?.hasRemote"
        class="primary"
        :disabled="!canCommit"
        :title="$t('Salva uma versão com {value1} {value2}, no seu computador (commit · {value3}+Enter)', { value1: (nSelected === 1 ? 'o' : 'os'), value2: (count(nSelected, 'arquivo marcado', 'arquivos marcados')), value3: (mod) })"
        @click="commit()"
      >
        <span v-if="state.busy === 'commit'" class="spinner" />
        <Icon v-else name="commit" />
        {{ $t('Salvar versão') }}<span class="n">{{ nSelected }}</span>
      </button>
      <GitSyncActions @feature="emit('feature')" @pull="emit('pull')" @publish="emit('publish')" />
    </div>
  </footer>
</template>

<style scoped>
.bar {
  flex: none;
  border-top: 1px solid var(--border);
  background: var(--panel);
  padding: 12px 14px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
label { display: block; font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--faint); margin-bottom: 5px; }
textarea { font-family: var(--mono); font-size: 12.5px; line-height: 1.5; padding-right: 76px; display: block; min-height: 52px; overflow-y: hidden; }
.msg-box { position: relative; }
.ai-btns { position: absolute; right: 6px; top: 50%; transform: translateY(-50%); display: flex; gap: 2px; }
.ai-msg { width: 30px; height: 30px; color: var(--accent); }
.ai-msg:hover:not(:disabled) { background: var(--accent-soft); }
.actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.gap { flex: 1; }
.op-hint { font-size: 12px; }
@media (max-width: 620px) {
  .bar { padding: 10px; gap: 8px; }
  .actions { gap: 6px; }
  .actions button { padding: 0 10px; }
  .gap { flex-basis: 100%; height: 0; }
}
.n {
  font-size: 11px; font-weight: 700; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px;
  display: inline-flex; align-items: center; justify-content: center;
  background: rgba(127, 127, 127, 0.18);
}
.primary .n { background: rgba(255, 255, 255, 0.25); }
</style>
