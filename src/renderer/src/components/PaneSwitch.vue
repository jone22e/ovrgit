<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { deployOverviewRows } from '@shared/deployOverviewRows'
import { count } from '../i18n'
import { myDoingCount, setPane, setShowDeploys, setShowTasks, state } from '../store'
import Icon from './Icon.vue'
import UserMenu from './UserMenu.vue'

/** Barra lateral de ícones: Git e Deploys abrem painéis sobre a área atual. */
const current = () => (state.tab === 'changes' ? state.pane : state.tab)
/** Agentes esperando resposta ou que falharam: selo no botão */
const needYou = computed(() => state.agentSnaps.filter((a) => a.status === 'waiting' || a.status === 'error').length)
const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | undefined
onMounted(() => { clock = setInterval(() => { now.value = Date.now() }, 1000) })
onUnmounted(() => { if (clock) clearInterval(clock) })
const deploys = computed(() => deployOverviewRows(state.deployOverview, state.deployShared, now.value))
const activeDeploys = computed(() => deploys.value.filter((row) => row.active).length)
const failedDeploys = computed(() => deploys.value.filter((row) => row.failed).length)
function go(v: 'agents' | 'changes' | 'files' | 'history') {
  if (v === 'changes') {
    if (state.showGit) {
      state.showGit = false
    } else {
      state.gitReturnTab = state.tab
      state.gitReturnPane = state.pane
      setShowDeploys(false)
      setShowTasks(false)
      state.showGit = true
    }
    return
  }
  state.showGit = false
  if (v === 'history' || v === 'agents') {
    state.tab = v
    return
  }
  state.tab = 'changes'
  setPane(v)
}
</script>

<template>
  <nav class="rail" :aria-label="$t('Áreas do projeto')">
    <button :class="{ on: current() === 'agents' }" :title="$t('Agentes: todas as janelas de agente abertas, o que cada uma precisa de você')" @click="go('agents')">
      <Icon name="bot" :size="18" /><span class="lbl">{{ $t('Agentes') }}</span><span v-if="needYou" class="need">{{ needYou }}</span>
    </button>
    <button :class="{ on: state.showGit }" :title="state.showGit ? $t('Fechar alterações') : $t('Abrir alterações')" @click="go('changes')">
      <Icon name="commit" :size="18" /><span class="lbl">{{ $t('Alterações') }}</span><span v-if="state.repo?.files.length" class="cnt">{{ state.repo.files.length }}</span>
    </button>
    <button :class="{ on: current() === 'files' }" :title="$t('Todos os arquivos do projeto: abrir no editor')" @click="go('files')">
      <Icon name="folder" :size="18" /><span class="lbl">{{ $t('Arquivos') }}</span>
    </button>
    <button :class="{ on: current() === 'history' }" :title="$t('Histórico: versões salvas e alterações guardadas')" @click="go('history')">
      <Icon name="history" :size="18" /><span class="lbl">{{ $t('Histórico') }}</span>
    </button>
    <button :class="{ on: state.showTasks }" :title="state.showTasks ? $t('Fechar tarefas') : $t('Tarefas do Ovseer')" @click="setShowTasks(!state.showTasks)">
      <Icon name="listTodo" :size="18" /><span class="lbl">{{ $t('Tarefas') }}</span>
      <span v-if="myDoingCount" class="run" :title="count(myDoingCount, 'tarefa em execução', 'tarefas em execução')" />
    </button>
    <button :class="{ on: state.showDeploys }" :title="activeDeploys ? $t('{value1} deploy(s) em execução', { value1: (activeDeploys) }) : $t('Acompanhar deploys dos projetos')" @click="setShowDeploys(!state.showDeploys)">
      <Icon name="cloudUp" :size="18" /><span class="lbl">{{ $t('Deploys') }}</span>
      <span v-if="activeDeploys" class="deploy-count">{{ activeDeploys }}</span>
      <span v-else-if="failedDeploys" class="deploy-failed" :title="$t('Há deploy que falhou')">!</span>
    </button>
    <span class="gap" />
    <button :class="{ on: state.showSkills }" :title="$t('Biblioteca de skills compartilhadas')" @click="state.showSkills = true"><Icon name="layers" :size="18" /><span class="lbl">{{ $t('Skills') }}</span></button>
    <!-- conta e configurações no pé, como no Codex -->
    <UserMenu side />
  </nav>
</template>

<style scoped>
/* barra vertical, da altura da janela abaixo da barra de topo; só ícones, o nome fica na dica */
.rail { display: flex; flex-direction: column; align-items: center; gap: 4px; width: 52px; flex: none; padding: 8px 0 10px; background: var(--panel); border-right: 1px solid var(--border); }
.gap { flex: 1; }
.rail button { position: relative; width: 38px; height: 38px; padding: 0; border: 0; border-radius: 10px; background: transparent; color: var(--muted); }
.rail button:hover:not(:disabled) { background: var(--hover); color: var(--text); }
.rail button.on { background: var(--accent-soft); color: var(--accent); }
/* o nome fica só para leitores de tela */
.lbl { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
/* selos no canto de fora do botão, sem cobrir o desenho do ícone: arquivos alterados (número com contorno na cor
   do tema) e agentes que precisam de você (âmbar cheio). O anel na cor do painel os separa do fundo do botão. */
.cnt, .need {
  position: absolute; top: -3px; right: -4px; min-width: 15px; height: 15px; padding: 0 3px; border-radius: 8px; box-sizing: border-box;
  display: inline-flex; align-items: center; justify-content: center; font-size: 9.5px; font-weight: 700; line-height: 1;
  font-variant-numeric: tabular-nums; box-shadow: 0 0 0 2px var(--panel);
}
.cnt { background: var(--panel); color: var(--accent); border: 1px solid color-mix(in srgb, var(--accent) 60%, transparent); }
.need { background: var(--mod); color: #1a1a1a; }
.deploy-count { position: absolute; top: -3px; right: -4px; min-width: 15px; height: 15px; padding: 0 3px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center; background: var(--accent); color: var(--on-accent); font-size: 9.5px; font-weight: 700; box-shadow: 0 0 0 2px var(--panel); }
.deploy-failed { position: absolute; top: -3px; right: -4px; width: 15px; height: 15px; border-radius: 50%; display: grid; place-items: center; background: var(--del); color: #fff; font-size: 10px; font-weight: 700; box-shadow: 0 0 0 2px var(--panel); }
/* tarefa sua em execução: um ponto na cor do tema */
.run { position: absolute; top: 4px; right: 5px; width: 7px; height: 7px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 2px var(--panel); }
</style>
