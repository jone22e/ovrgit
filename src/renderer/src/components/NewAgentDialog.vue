<script setup lang="ts">
import { t as translate } from '../i18n'
import { isPlanMode } from '@shared/checklist'
import { onMounted, onUnmounted, ref } from 'vue'
import { MODES, PROVIDER_LABEL } from '@shared/models'
import type { AgentEffort, AgentMode, CliProvider, KnownModels, ProviderStatus } from '@shared/types'
import { api, beginTask, state, taskBrief, toast } from '../store'
import { AGENT_PREFS, readAgentPrefs, type AgentPrefs } from '../agentPrefs'
import Icon from './Icon.vue'
import Modal from './Modal.vue'
import ModelPicker from './ModelPicker.vue'

/** "Novo agente": escolhe Claude ou ChatGPT, modelo, esforço e a primeira tarefa; abre uma janela só do agente. */
const emit = defineEmits<{ close: [] }>()

const prefs = readAgentPrefs()
const provider = ref<CliProvider>(prefs.provider)
const model = ref(prefs.model[prefs.provider])
const effort = ref<AgentEffort>(prefs.effort[prefs.provider])
const fast = ref(false)
// o Plano pode ser escolhido aqui, mas não vira o padrão: o diálogo sempre abre num modo que executa
const START_MODES = MODES
// toda conversa nova começa em Controle Total (o modo escolhido vale só para a conversa)
const mode = ref<AgentMode>('full')

const known = ref<KnownModels | null>(null)
const detected = ref<ProviderStatus | null>(null)
const opening = ref(false)


// o seletor lembra o último modelo/esforço de cada IA durante o diálogo; aqui entram os guardados entre sessões
const defaults = Object.fromEntries((['claude', 'codex', 'agy', 'ollama'] as CliProvider[]).map((p) => [p, { model: prefs.model[p], effort: prefs.effort[p] }]))

onMounted(async () => {
  ;[known.value, detected.value] = await Promise.all([api.knownModels().catch(() => null), api.detectProviders().catch(() => null)])
})


const CLI_NAME: Record<CliProvider, string> = { claude: 'Claude Code', codex: 'Codex CLI', agy: 'Antigravity CLI', ollama: 'Ollama' }
const INSTALL: Record<CliProvider, string> = {
  claude: 'Instale em claude.com/claude-code.',
  codex: 'Instale com "npm i -g @openai/codex".',
  agy: 'Instale o Antigravity (Google) e rode "agy" uma vez para entrar.',
  ollama: 'Use o botão de instalação no seletor de modelos.'
}
void PROVIDER_LABEL

/** Tarefa do Ovseer a executar (vinda de "Iniciar com agente" no painel de tarefas) */
const task = ref(state.newAgentTask)
/** Pedido pronto (ex.: resolver conflitos do merge) */
const brief = ref(state.newAgentBrief)

async function openAgent() {
  if (!state.repo) return
  detected.value = await api.detectProviders().catch(() => detected.value)
  if (detected.value && !detected.value[provider.value]) {
    toast(translate('{value1} não foi encontrado neste computador.', { value1: CLI_NAME[provider.value] }))
    return
  }
  opening.value = true
  try {
    let firstMessage: string | undefined
    if (task.value) {
      // plano aprovado vira o pedido; a linha de trabalho da tarefa é criada como no botão "Começar"
      const detail = await api.ovseerTaskDetail(task.value.id).catch(() => null)
      firstMessage = taskBrief(task.value, detail?.plan ?? '')
      await beginTask(task.value, detail ?? undefined)
    } else if (brief.value) firstMessage = brief.value.message
    localStorage.setItem(
      AGENT_PREFS,
      JSON.stringify({ provider: provider.value, model: { ...prefs.model, [provider.value]: model.value }, effort: { ...prefs.effort, [provider.value]: effort.value }, mode: isPlanMode(mode.value) ? (isPlanMode(prefs.mode) ? 'full' : prefs.mode) : mode.value } satisfies AgentPrefs)
    )
    await api.agentOpen({
      provider: provider.value,
      model: model.value,
      effort: effort.value,
      mode: mode.value,
      fast: provider.value === 'codex' && fast.value,
      cwd: state.repo.root,
      firstMessage
    })
    emit('close')
  } catch (e) {
    state.error = String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  } finally {
    opening.value = false
  }
}

// ⌘/Ctrl+Enter abre o agente
function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault()
    openAgent()
  }
}
onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <Modal :title="$t('Novo agente')" :width="520" @close="emit('close')">
    <p class="where">
      <Icon name="folder" :size="13" class="faint" />
      {{ $t('Trabalha em') }} <strong>{{ state.repo?.name }}</strong>
      <span v-if="state.repo?.branch" class="faint"> · <Icon name="branch" :size="11" /> {{ state.repo.branch }}</span>
    </p>
    <div v-if="task" class="task">
      <Icon name="task" :size="14" class="faint" />
      <span class="task-text">
        <span><span class="key mono">{{ task.key }}</span> {{ task.title }}</span>
        <small class="faint">{{ $t('O agente recebe o plano aprovado como primeira mensagem, e a linha de trabalho da tarefa é criada antes.') }}</small>
      </span>
      <button type="button" class="ghost icon small" :title="$t('Abrir sem tarefa')" @click="task = null"><Icon name="x" :size="12" /></button>
    </div>
    <div v-if="brief" class="task">
      <Icon name="merge" :size="14" class="faint" />
      <span class="task-text">
        <span>{{ $t(brief.label) }}</span>
        <small class="faint">{{ $t('O agente recebe a lista de conflitos e a orientação de resolver sem commitar; você conclui pelo app.') }}</small>
      </span>
      <button type="button" class="ghost icon small" :title="$t('Abrir sem esse pedido')" @click="brief = null"><Icon name="x" :size="12" /></button>
    </div>

    <ModelPicker v-model:provider="provider" v-model:model="model" v-model:effort="effort" v-model:fast="fast" inline providers :known="known" :defaults="defaults" />
    <p v-if="detected && !detected[provider]" class="bad">
      {{ CLI_NAME[provider] }} {{ $t('não foi encontrado.') }} {{ INSTALL[provider] }}
    </p>

    <div>
      <div class="lbl">{{ $t('Permissões') }}</div>
      <div class="modes">
        <button v-for="m in START_MODES" :key="m.id" type="button" class="mode" :class="{ active: mode === m.id }" @click="mode = m.id">
          <span class="mode-ic"><Icon :name="m.icon" :size="14" /></span>
          <span class="mode-text">
            <span class="name">{{ $t(m.label) }}</span>
            <span class="hint">{{ $t(m.hint) }}</span>
          </span>
        </button>
      </div>
    </div>

    <template #footer>
      <button @click="emit('close')">{{ $t('Cancelar') }}</button>
      <button class="primary" :disabled="opening" @click="openAgent">
        <span v-if="opening" class="spinner" />
        <Icon v-else name="bot" :size="14" />
        {{ $t('Abrir agente') }}
      </button>
    </template>
  </Modal>
</template>

<style scoped>
.where { margin: 0; display: flex; align-items: center; gap: 6px; font-size: 12.5px; flex-wrap: wrap; }
.task { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border: 1px solid var(--accent); background: var(--accent-soft); border-radius: 10px; }
.task-text { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; font-size: 12.5px; font-weight: 600; }
.task-text small { font-weight: 400; font-size: 11.5px; line-height: 1.35; }
.task .key { color: var(--accent); font-size: 11px; font-weight: 800; margin-right: 4px; }
.task .icon.small { width: 24px; height: 24px; flex: none; }
.lbl { font-size: 12px; color: var(--muted); margin-bottom: 6px; }
/* lista: uma linha por modo, com o marcador de escolha, o ícone e a descrição ao lado */
.modes { display: flex; flex-direction: column; gap: 4px; }
.mode { height: 60px; padding: 0 12px; align-items: center; justify-content: flex-start; gap: 12px; text-align: left; white-space: normal; }
.mode.active { border-color: var(--accent); background: var(--accent-soft); }
.mode-ic { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: var(--panel-2); color: var(--muted); flex: none; }
.mode.active .mode-ic { color: var(--accent); }
.mode-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.mode .name { font-weight: 600; }
.mode .hint { font-size: 11.5px; color: var(--muted); font-weight: 400; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.bad { margin: 0; font-size: 12px; color: var(--del); }
textarea { font-size: 13px; line-height: 1.45; }
</style>
