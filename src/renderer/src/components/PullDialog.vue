<script setup lang="ts">
import { state } from '../store'
import Modal from './Modal.vue'

const emit = defineEmits<{ close: []; confirm: [] }>()
</script>

<template>
  <Modal :title="$t('Baixar')" @close="emit('close')">
    <p>{{ $t('Existem') }} <strong>{{ state.repo?.files.length }} {{ $t('alterações não commitadas') }}</strong>.</p>
    <p class="muted">
      {{ $t('O Ovseer pode guardar essas alterações (stash), baixar do remoto e depois restaurá-las. Se houver conflito, elas continuam salvas em') }} <span class="mono">{{ $t('git stash list') }}</span>.
    </p>
    <template #footer>
      <button @click="emit('close')">{{ $t('Cancelar') }}</button>
      <button class="primary" autofocus @click="emit('confirm')">{{ $t('Guardar e baixar') }}</button>
    </template>
  </Modal>
</template>

<style scoped>
p { margin: 0; }
</style>
