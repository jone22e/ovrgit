<script setup lang="ts">
import { computed } from 'vue'
import { abortOperation, continueOperation, openInEditor, resolveWithAgent, state } from '../store'
import Icon from './Icon.vue'

const op = computed(() => state.repo?.operation)
const conflicts = computed(() => state.repo?.conflicts ?? 0)
const NAME = { merge: 'Merge', rebase: 'Rebase', 'cherry-pick': 'Cherry-pick', revert: 'Revert' } as const
</script>

<template>
  <div v-if="op" class="banner" :class="{ done: !conflicts }">
    <Icon :name="conflicts ? 'alert' : 'check'" :size="18" />
    <div class="text">
      <strong>{{ NAME[op] }} {{ $t('em andamento') }}</strong>
      <span v-if="conflicts">
        · {{ conflicts }} {{ $t('arquivo') }}{{ conflicts === 1 ? '' : 's' }} {{ $t('em conflito. Escolha a versão de cada um abaixo, ou edite no editor e clique em "Resolvido".') }}
      </span>
      <span v-else> {{ $t('· conflitos resolvidos. Pode concluir.') }}</span>
    </div>
    <button v-if="conflicts" class="small" :title="$t('Abre um agente de IA com a lista de conflitos para resolver; você conclui o merge depois')" @click="resolveWithAgent">
      <Icon name="squarePen" :size="13" /> {{ $t('Resolver com agente') }}
    </button>
    <button class="small" @click="openInEditor"><Icon name="external" :size="13" /> {{ $t('Abrir no editor') }}</button>
    <button class="small" :disabled="!!state.busy" @click="abortOperation">{{ $t('Abortar') }}</button>
    <button class="small primary" :disabled="conflicts > 0 || !!state.busy" @click="continueOperation">
      <span v-if="state.busy === 'merge'" class="spinner" />
      {{ $t('Concluir') }} {{ NAME[op].toLowerCase() }}
    </button>
  </div>
</template>

<style scoped>
.banner {
  display: flex; align-items: center; gap: 10px; flex: none;
  padding: 10px 14px; background: var(--del-bg); color: var(--text);
  border-bottom: 1px solid var(--border);
}
.banner > svg { color: var(--del); }
.banner.done { background: var(--add-bg); }
.banner.done > svg { color: var(--add); }
.text { flex: 1; min-width: 0; font-size: 12.5px; }
</style>
