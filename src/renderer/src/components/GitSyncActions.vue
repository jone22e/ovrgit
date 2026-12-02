<script setup lang="ts">
import { count } from '../i18n'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { commit, push, state } from '../store'
import Icon from './Icon.vue'

const props = withDefaults(defineProps<{ compact?: boolean }>(), { compact: false })
const emit = defineEmits<{ feature: []; pull: []; publish: [] }>()
const mod = window.ovseer.platform === 'darwin' ? '⌘' : 'Ctrl'

/** send: branch já publicada · publishBranch: há remote, mas a branch não existe nele · publishRepo: sem remote */
const sendMode = computed(() =>
  !state.repo?.hasRemote ? 'publishRepo' : state.repo.published ? 'send' : 'publishBranch'
)

const nSelected = computed(() => state.selected.size)
const canCommit = computed(() => nSelected.value > 0 && state.message.trim() !== '' && !state.busy)

// com arquivos marcados, o envio vira "Salvar e enviar"; o menu da setinha permite apenas salvar
const saveAndSend = computed(() => !props.compact && nSelected.value > 0 && !state.repo?.operation && sendMode.value !== 'publishRepo')
const menuOpen = ref(false)
const split = ref<HTMLElement>()
const onDoc = (e: MouseEvent) => {
  if (menuOpen.value && split.value && !split.value.contains(e.target as Node)) menuOpen.value = false
}
onMounted(() => document.addEventListener('mousedown', onDoc))
onUnmounted(() => document.removeEventListener('mousedown', onDoc))
function saveOnly() {
  menuOpen.value = false
  commit()
}
/** "Criar Feature" mora no menu da setinha do botão de enviar (com ou sem arquivos marcados) */
const canFeature = computed(() => !state.busy && !!state.repo?.branch && !state.repo?.operation)
function feature() {
  menuOpen.value = false
  emit('feature')
}

// envio: o botão enche como uma barra de progresso colorida. O git não informa quanto falta, então a barra anda
// por etapas (salvar até ~40%, enviar até ~92%, sempre desacelerando) e completa quando termina: verde se deu
// certo, vermelho se falhou
type SendPhase = 'idle' | 'run' | 'ok' | 'fail'
const sendPhase = ref<SendPhase>('idle')
const sendP = ref(0)
let sendTarget = 0
let sendFrame = 0
let sendEnd: ReturnType<typeof setTimeout> | undefined
let resultBefore: typeof state.result = null
function sendLoop() {
  sendP.value += (sendTarget - sendP.value) * (sendTarget === 1 ? 0.25 : 0.02)
  sendFrame = sendTarget === 1 && sendP.value > 0.995 ? 0 : requestAnimationFrame(sendLoop)
  if (!sendFrame) sendP.value = 1
}
function sendTo(target: number) {
  clearTimeout(sendEnd)
  if (sendPhase.value !== 'run') {
    sendPhase.value = 'run'
    sendP.value = 0
    resultBefore = state.result
  }
  sendTarget = Math.max(sendTarget, target)
  if (!sendFrame) sendFrame = requestAnimationFrame(sendLoop)
}
watch(
  () => state.busy,
  (b) => {
    if (b === 'commit') sendTo(0.4)
    else if (b === 'push') sendTo(0.92)
    else if (!b && sendPhase.value === 'run')
      // entre salvar e enviar o estado fica livre por um instante: só termina se o envio não começar logo
      sendEnd = setTimeout(() => {
        if (state.busy) return
        const failed = !!state.error || (state.result !== resultBefore && state.result?.ok === false)
        sendPhase.value = failed ? 'fail' : 'ok'
        sendTarget = 1
        if (!sendFrame) sendFrame = requestAnimationFrame(sendLoop)
        sendEnd = setTimeout(() => {
          sendPhase.value = 'idle'
          sendP.value = sendTarget = 0
        }, 1100)
      }, 120)
  }
)
onUnmounted(() => {
  cancelAnimationFrame(sendFrame)
  clearTimeout(sendEnd)
})
const sendClass = computed(() => (sendPhase.value === 'idle' ? {} : { sending: true, [sendPhase.value]: true }))
const sendStyle = computed(() => ({ '--p': sendP.value.toFixed(4) }))
</script>

<template>
  <div class="sync-actions" :class="{ compact }">
    <button
      :disabled="!!state.busy || !!state.repo?.operation || !state.repo?.published"
      :title="state.repo?.published ? $t('Receber: traz para o seu computador o que outras pessoas enviaram ao servidor (pull)') : $t('Esta linha de trabalho ainda não existe no servidor: envie primeiro')"
      @click="$emit('pull')"
      class="sync-button"
      :class="{ 'ghost icon': compact }"
      :aria-label="compact ? $t('Baixar') : $t('Receber')"
    >
      <span v-if="state.busy === 'pull'" class="spinner" />
      <Icon v-else name="down" />
      <template v-if="!compact">{{ $t('Receber') }}<span v-if="state.repo?.behind" class="n">{{ state.repo.behind }}</span></template>
    </button>
    <div v-if="saveAndSend" ref="split" class="split">
      <button
        class="primary main sync-button"
        :class="sendClass"
        :style="sendStyle"
        :disabled="!canCommit"
        :aria-label="sendMode === 'send' ? $t('Salvar e enviar') : $t('Salvar e publicar')"
        :title="$t('Salva uma versão com {value1} {value2} e já manda para o servidor (commit + push)', { value1: (nSelected === 1 ? 'o' : 'os'), value2: (count(nSelected, 'arquivo marcado', 'arquivos marcados')) })"
        @click="commit(true)"
      >
        <span v-if="sendPhase !== 'idle'" class="fill" />
        <span v-if="state.busy === 'commit' || state.busy === 'push'" class="spinner" />
        <Icon v-else name="up" />
        {{ sendMode === 'send' ? $t('Salvar e enviar') : $t('Salvar e publicar') }}<span class="n">{{ nSelected }}</span>
      </button>
      <button class="primary icon more" :disabled="!!state.busy" :title="$t('Outras opções')" @click="menuOpen = !menuOpen">
        <Icon name="chevron" :size="14" class="caret" />
      </button>
      <div v-if="menuOpen" class="menu">
        <button class="ghost item" :disabled="!canCommit" :title="$t('Guarda a versão só no seu computador, sem enviar')" @click="saveOnly">
          <Icon name="commit" :size="14" />
          <span>{{ $t('Apenas salvar') }}</span>
          <kbd class="faint">{{ mod }}{{ $t('+Enter') }}</kbd>
        </button>
        <button class="ghost item" :disabled="!canFeature" :title="$t('Separa o seu trabalho numa branch própria, atualizada com o servidor, e envia')" @click="feature">
          <Icon name="feature" :size="14" />
          <span>{{ $t('Criar Feature…') }}</span>
          <kbd class="faint">{{ mod }}{{ $t('+⇧F') }}</kbd>
        </button>
      </div>
    </div>
    <template v-if="!saveAndSend">
    <div v-if="sendMode === 'send'" ref="split" class="split">
      <button
        class="main sync-button"
        :class="[sendClass, { 'ghost icon': compact }]"
        :style="sendStyle"
        :disabled="!!state.busy || !!state.repo?.operation"
        :aria-label="$t('Enviar')"
        :title="$t('Enviar: manda as versões salvas no seu computador para o servidor, onde a equipe vê (push)')"
        @click="push"
      >
        <span v-if="sendPhase !== 'idle'" class="fill" />
        <span v-if="state.busy === 'push'" class="spinner" />
        <Icon v-else name="up" />
        <template v-if="!compact">{{ $t('Enviar') }}<span v-if="state.repo?.ahead" class="n">{{ state.repo.ahead }}</span></template>
      </button>
      <button v-if="!compact" class="icon more plain" :disabled="!!state.busy" :title="$t('Outras opções')" @click="menuOpen = !menuOpen">
        <Icon name="chevron" :size="14" class="caret" />
      </button>
      <div v-if="!compact && menuOpen" class="menu">
        <button class="ghost item" :disabled="!canFeature" :title="$t('Separa o seu trabalho numa branch própria, atualizada com o servidor, e envia')" @click="feature">
          <Icon name="feature" :size="14" />
          <span>{{ $t('Criar Feature…') }}</span>
          <kbd class="faint">{{ mod }}{{ $t('+⇧F') }}</kbd>
        </button>
      </div>
    </div>
    <button
      v-else
      class="publish sync-button"
      :aria-label="sendMode === 'publishRepo' ? $t('Publicar') : $t('Publicar branch')"
      :class="[sendClass, { icon: compact }]"
      :style="sendStyle"
      :disabled="!!state.busy || !!state.repo?.operation || !state.repo?.hasCommits"
      :title="
        sendMode === 'publishRepo'
          ? $t('Este projeto ainda não está em nenhum servidor: publicar no GitHub ou em outro endereço')
          : $t('A linha de trabalho {value1} ainda não está no servidor: enviar pela primeira vez (git push -u)', { value1: (state.repo?.branch) })
      "
      @click="sendMode === 'publishRepo' ? $emit('publish') : push()"
    >
      <span v-if="sendPhase !== 'idle'" class="fill" />
      <span v-if="state.busy === 'push'" class="spinner" />
      <Icon v-else name="cloudUp" />
      <template v-if="!compact">{{ sendMode === 'publishRepo' ? $t('Publicar') : $t('Publicar branch') }}<span v-if="state.repo?.unpublished" class="n">{{ state.repo.unpublished }}</span></template>
    </button>
    </template>
  </div>
</template>

<style scoped>
.sync-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; -webkit-app-region: no-drag; }
.sync-actions.compact { flex-wrap: nowrap; }
.compact .split .main { border-radius: var(--radius); }
.sync-button { flex: none; }
.publish { background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); color: var(--accent); }
.publish:hover:not(:disabled) { background: color-mix(in srgb, var(--accent) 22%, transparent); }
.split { position: relative; display: inline-flex; }
.split .main { border-top-right-radius: 0; border-bottom-right-radius: 0; }
.split .more {
  width: 28px; border-top-left-radius: 0; border-bottom-left-radius: 0;
  border-left-color: color-mix(in srgb, var(--on-accent) 35%, var(--accent));
}
.split .more.plain { border-left-color: var(--border); }
.caret { transform: rotate(-90deg); }
.menu .item:disabled { opacity: 0.5; }
.menu {
  position: absolute; right: 0; bottom: calc(100% + 6px); z-index: 60; width: 260px; padding: 6px;
  background: var(--panel); border: 1px solid var(--border); border-radius: 10px; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.3);
}
.menu .item { width: 100%; justify-content: flex-start; }
.menu .item span { flex: 1; text-align: left; }
.menu kbd { font-family: var(--mono); font-size: 11px; }
.n { display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: rgba(127, 127, 127, .18); font-size: 11px; font-weight: 700; }
.primary .n { background: rgba(255, 255, 255, .25); }
/* envio em andamento: o botão vira barra de progresso nas cores do tema (trilho suave, faixa na cor de destaque
   com um brilho que corre por ela) */
.sending, .sending:disabled {
  position: relative; overflow: hidden; isolation: isolate; opacity: 1;
  background: var(--accent-soft); border-color: var(--accent); color: var(--text);
}
.sending .fill {
  position: absolute; inset: 0; z-index: -1; pointer-events: none;
  transform-origin: left; transform: scaleX(var(--p, 0));
  background:
    linear-gradient(100deg, transparent 30%, color-mix(in srgb, #fff 35%, transparent) 50%, transparent 70%) 0 0 / 250% 100% no-repeat,
    linear-gradient(90deg, var(--accent-strong), var(--accent));
  animation: send-shine 1.4s linear infinite;
}
.sending.ok .fill { background: var(--add); animation: none; }
:root[data-theme='terminal'] .sending:not(.ok, .fail) .fill { background: var(--accent); animation: none; }
.sending.fail .fill { background: var(--del); animation: none; }
.sending.ok, .sending.fail { color: #fff; border-color: transparent; }
@keyframes send-shine { from { background-position: 150% 0, 0 0; } to { background-position: -150% 0, 0 0; } }
@media (prefers-reduced-motion: reduce) { .sending .fill { animation: none; } }
</style>
