<script setup lang="ts">
import { computed } from 'vue'
import logo from '../assets/logo.png'
import { openNewAgent, setShowDeploys, setShowDiff, setShowDock, setShowTerminal, state } from '../store'
import Icon from './Icon.vue'
import GitSyncActions from './GitSyncActions.vue'
import AgentHistoryMenu from './AgentHistoryMenu.vue'
import BranchSwitcher from './BranchSwitcher.vue'
import DeployMenu from './DeployMenu.vue'
import DeployActivity from './DeployActivity.vue'
import ProjectSwitcher from './ProjectSwitcher.vue'
import RecordMenu from './RecordMenu.vue'
import ServicesMenu from './ServicesMenu.vue'
import UsageChip from './UsageChip.vue'
import UserMenu from './UserMenu.vue'

const emit = defineEmits<{ pull: []; publish: [] }>()

const simulatorOpen = defineModel<boolean>('simulator', { default: false })
const switcherOpen = defineModel<boolean>('switcher', { default: false })
const mod = window.ovseer.platform === 'darwin' ? '⌘' : 'Ctrl+'
const otherDeploys = computed(() => state.deployOverview.filter(({ root, snapshot }) => snapshot.operation && root !== state.repo?.root))
</script>

<template>
  <header class="topbar">
    <img :src="logo" class="logo" alt="Ovseer" title="Ovseer" />
    <!-- as tarefas do Ovseer ficam na barra lateral de ícones -->
    <span class="task-btns">
      <button class="ghost icon" :title="$t('Novo agente de IA (Claude ou ChatGPT) neste projeto')" @click="openNewAgent()">
        <Icon name="squarePen" />
      </button>
      <AgentHistoryMenu />
    </span>

    <template v-if="state.repo">
      <ProjectSwitcher v-model:open="switcherOpen" />
      <BranchSwitcher />
      <GitSyncActions compact @pull="emit('pull')" @publish="emit('publish')" />
      <DeployMenu />
      <span v-if="state.repo.ahead" class="badge wide-only" :title="$t('Versões salvas no seu computador que ainda não foram enviadas')">
        <Icon name="up" :size="12" />{{ state.repo.ahead }}
      </span>
      <span v-if="state.repo.behind" class="badge wide-only" :title="$t('Versões novas no servidor que você ainda não baixou')">
        <Icon name="down" :size="12" />{{ state.repo.behind }}
      </span>
      <span v-if="!state.repo.hasRemote" class="badge wide-only" :title="$t('Este projeto ainda não está em nenhum servidor')">{{ $t('só no computador') }}</span>
    </template>

    <span class="spacer" />
    <div v-if="otherDeploys.length" class="deploy-activity" :aria-label="$t('Deploys de outros projetos em execução')">
      <DeployActivity v-for="deploy in otherDeploys" :key="deploy.root" :deploy="deploy" @click="setShowDeploys(true)" />
    </div>
    <UsageChip />
    <ServicesMenu />
    <RecordMenu />
    <button type="button" class="ghost icon" :class="{ on: simulatorOpen }" :aria-pressed="simulatorOpen" :title="$t('Simuladores iOS e Android')" @click="simulatorOpen = !simulatorOpen"><Icon name="smartphone" /></button>

    <template v-if="state.repo">
      <span class="layout">
        <!-- na aba Agentes o painel lateral é a conversa ao lado dos cartões; nas outras abas, o diff -->
        <button
          v-if="state.tab === 'agents'"
          class="ghost icon"
          :class="{ on: state.showDock }"
          :title="state.showDock ? $t('Esconder a conversa ao lado dos cartões') : $t('Mostrar a conversa ao lado dos cartões')"
          @click="setShowDock(!state.showDock)"
        >
          <Icon name="panel" />
        </button>
        <button
          v-else
          class="ghost icon"
          :class="{ on: state.showDiff }"
          :title="state.showDiff ? $t('Fechar o diff ({value1}D)', { value1: mod }) : $t('Abrir o diff ({value1}D)', { value1: mod })"
          @click="setShowDiff(!state.showDiff)"
        >
          <Icon name="panel" />
        </button>
        <button
          class="ghost icon"
          :class="{ on: state.showTerminal }"
          :title="state.showTerminal ? $t('Fechar o terminal (Ctrl+`)') : $t('Abrir o terminal (Ctrl+`)')"
          @click="setShowTerminal(!state.showTerminal)"
        >
          <Icon name="panelBottom" />
        </button>
      </span>
    </template>
    <!-- sem projeto não há barra lateral: a conta fica aqui -->
    <UserMenu v-if="!state.repo" />
  </header>
</template>

<style scoped>
.topbar {
  height: var(--titlebar);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  border-bottom: 1px solid var(--border);
  background: var(--panel);
  -webkit-app-region: drag;
  flex: none;
}
:root[data-platform='darwin'] .topbar { padding-left: 94px; }
:root[data-theme='leonida'] .topbar { position: relative; border-bottom-color: transparent; }
:root[data-theme='leonida'] .topbar::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: linear-gradient(90deg, var(--accent), var(--mod)); pointer-events: none; }
:root[data-platform='win32'] .topbar,
:root[data-platform='linux'] .topbar { padding-right: 146px; }
button { -webkit-app-region: no-drag; }
.logo { width: 24px; height: 24px; margin-right: 2px; }
.spacer { flex: 1; min-width: 4px; }
.deploy-activity { display: flex; align-items: center; gap: 6px; min-width: 0; max-width: min(50vw, 800px); overflow-x: auto; scrollbar-width: none; -webkit-app-region: no-drag; }
.deploy-activity::-webkit-scrollbar { display: none; }
.task-btns { display: flex; gap: 2px; margin-right: 4px; -webkit-app-region: no-drag; }
.task-btns button { position: relative; }
.layout { display: flex; gap: 2px; -webkit-app-region: no-drag; }
.layout .on { color: var(--accent); background: var(--accent-soft); }
.branch { min-width: 0; max-width: 240px; overflow: hidden; }
.branch span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 720px) {
  .wide-only { display: none; }
  .branch { max-width: 130px; }
}
@media (max-width: 600px) {
  .topbar { gap: 4px; }
}
</style>
