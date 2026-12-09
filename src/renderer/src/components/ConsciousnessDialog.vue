<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import type { AgentHandoff } from '@shared/types'
import { CONSCIOUSNESS_NAME_MAX, type ConsciousnessSummary } from '@shared/consciousness'
import { interfaceLocale, t as translate } from '../i18n'
import Icon from './Icon.vue'
import Modal from './Modal.vue'

/**
 * As duas pontas da consciência, abertas pelo menu "/" da conversa:
 * `save` pede o nome com que o documento do agente será salvo na conta; `import` lista as salvas para trazer uma.
 */
const props = defineProps<{
  mode: 'save' | 'import'
  /** Janela do agente que recebe a consciência importada */
  uid: string
  /** Nome sugerido ao salvar (o título da conversa) */
  suggestion?: string
  /** O agente está trabalhando: o pedido de gerar entra na fila */
  busyAgent?: boolean
}>()
const emit = defineEmits<{ close: []; save: [name: string]; imported: [handoff: AgentHandoff] }>()

const api = window.ovseer
const items = ref<ConsciousnessSummary[]>([])
const loading = ref(true)
const loaded = ref(false)
const error = ref('')
const working = ref<string | null>(null)
const message = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

async function load() {
  loading.value = true
  error.value = ''
  try {
    items.value = await api.consciousnessList()
    loaded.value = true
  } catch (e) {
    error.value = message(e)
  } finally {
    loading.value = false
  }
}

// ---------- salvar ----------
const name = ref((props.suggestion ?? '').replace(/\s+/g, ' ').trim().slice(0, CONSCIOUSNESS_NAME_MAX))
const nameInput = ref<HTMLInputElement>()
const cleanName = computed(() => name.value.replace(/\s+/g, ' ').trim())
const replaces = computed(() => items.value.some((i) => i.name === cleanName.value))
// só libera com a lista carregada: sem conta conectada o agente escreveria o documento e ele não teria onde ficar
const canSave = computed(() => loaded.value && !!cleanName.value)
function submit() {
  if (canSave.value) emit('save', cleanName.value)
}

// ---------- importar ----------
const search = ref('')
const searchInput = ref<HTMLInputElement>()
const current = ref(0)
const plain = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const filtered = computed(() => {
  const q = plain(search.value.trim())
  return q ? items.value.filter((i) => plain(`${i.name} ${i.project ?? ''}`).includes(q)) : items.value
})
watch(search, () => (current.value = 0))
const when = (iso: string) => new Date(iso).toLocaleString(interfaceLocale.value, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
async function pick(item: ConsciousnessSummary | undefined) {
  if (!item || working.value) return
  working.value = item.id
  error.value = ''
  try {
    emit('imported', await api.agentImportConsciousness(props.uid, item.id))
  } catch (e) {
    error.value = message(e)
  } finally {
    working.value = null
  }
}
async function remove(item: ConsciousnessSummary) {
  if (working.value || !confirm(translate('Apagar a consciência “{value1}” da sua conta? Não dá para desfazer.', { value1: item.name }))) return
  working.value = item.id
  error.value = ''
  try {
    await api.consciousnessDelete(item.id)
    items.value = items.value.filter((i) => i.id !== item.id)
    current.value = Math.min(current.value, Math.max(0, filtered.value.length - 1))
  } catch (e) {
    error.value = message(e)
  } finally {
    working.value = null
  }
}
function onListKey(e: KeyboardEvent) {
  const n = filtered.value.length
  if (!n || e.isComposing) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    current.value = (current.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n
  } else if (e.key === 'Enter') {
    e.preventDefault()
    void pick(filtered.value[Math.min(current.value, n - 1)])
  }
}

onMounted(() => {
  void load()
  nextTick(() => {
    if (props.mode === 'save') nameInput.value?.select()
    else searchInput.value?.focus()
  })
})
</script>

<template>
  <Modal :title="mode === 'save' ? $t('Gerar consciência') : $t('Importar consciência')" :width="mode === 'save' ? 460 : 520" show-close @close="emit('close')">
    <form v-if="mode === 'save'" class="save" @submit.prevent="submit">
      <p class="muted intro">{{ $t('O agente escreve o que outro agente precisa saber para continuar este assunto, e o documento fica salvo na sua conta do Ovseer. Em uma conversa nova, digite / e escolha Importar consciência.') }}</p>
      <label>{{ $t('Nome') }}
        <input ref="nameInput" v-model="name" type="text" :maxlength="CONSCIOUSNESS_NAME_MAX" :placeholder="$t('Nome da consciência')" spellcheck="false" />
      </label>
      <p v-if="error" class="warn" role="alert">{{ error }}</p>
      <p v-else-if="loading" class="faint note"><span class="spinner" /> {{ $t('Conferindo a sua conta do Ovseer…') }}</p>
      <p v-else-if="replaces" class="note replace"><Icon name="alert" :size="13" /> {{ $t('Já existe uma consciência com este nome: ela será substituída.') }}</p>
      <p v-if="busyAgent && !error" class="faint note">{{ $t('O agente está trabalhando: o pedido entra na fila e sai quando ele terminar.') }}</p>
    </form>

    <div v-else class="import">
      <label class="search-field"><Icon name="search" :size="15" aria-hidden="true" /><input ref="searchInput" v-model="search" type="search" :placeholder="$t('Buscar consciência')" :aria-label="$t('Buscar consciência')" @keydown="onListKey" /></label>
      <p v-if="error" class="warn" role="alert">{{ error }}</p>
      <p v-if="loading" class="faint note"><span class="spinner" /> {{ $t('Carregando…') }}</p>
      <p v-else-if="loaded && !items.length" class="muted note">{{ $t('Nenhuma consciência salva ainda. Em uma conversa, digite / e escolha Gerar consciência.') }}</p>
      <p v-else-if="loaded && !filtered.length" class="muted note">{{ $t('Nenhuma consciência encontrada.') }}</p>
      <ul v-if="filtered.length" class="list">
        <li v-for="(item, i) in filtered" :key="item.id" class="row" :class="{ cur: i === current }" @mouseenter="current = i">
          <button type="button" class="ghost pick" :disabled="!!working" @click="pick(item)">
            <Icon name="cloud" :size="15" class="faint" />
            <span class="copy">
              <strong class="ellipsis">{{ item.name }}</strong>
              <small class="faint ellipsis">{{ item.project ? `${item.project} · ` : '' }}{{ when(item.updatedAt) }}</small>
            </span>
            <span v-if="working === item.id" class="spinner" />
          </button>
          <button type="button" class="ghost icon rm" :disabled="!!working" :title="$t('Apagar esta consciência')" :aria-label="$t('Apagar esta consciência')" @click="remove(item)"><Icon name="trash" :size="13" /></button>
        </li>
      </ul>
      <p v-if="filtered.length" class="faint note">{{ $t('O documento aparece na conversa para você conferir e editar, e vai escondido com a sua primeira mensagem.') }}</p>
    </div>

    <template v-if="mode === 'save'" #footer>
      <button type="button" @click="emit('close')">{{ $t('Cancelar') }}</button>
      <button type="button" class="primary" :disabled="!canSave" @click="submit">{{ $t('Gerar e salvar') }}</button>
    </template>
  </Modal>
</template>

<style scoped>
.save, .import { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.intro { margin: 0; font-size: 12.5px; line-height: 1.5; }
label { display: flex; flex-direction: column; gap: 5px; font-size: 12px; }
label input { width: 100%; }
.note { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12px; line-height: 1.45; }
.note.replace { color: var(--muted); }
.warn { margin: 0; font-size: 12.5px; color: var(--del); }
.search-field { display: flex; flex-direction: row; align-items: center; height: 34px; gap: 8px; padding: 0 10px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); color: var(--muted); cursor: text; transition: border-color 0.12s, box-shadow 0.12s; }
.search-field:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.search-field input { appearance: none; min-width: 0; width: 100%; padding: 0; border: 0; outline: none; background: transparent; color: var(--text); font-size: 12.5px; user-select: text; }
.search-field input::placeholder { color: var(--muted); opacity: 1; }
.list { list-style: none; margin: 0; padding: 0; max-height: 46vh; overflow: auto; display: flex; flex-direction: column; gap: 2px; }
.row { display: flex; align-items: center; gap: 4px; border-radius: 8px; min-width: 0; }
.row.cur { background: var(--hover); }
.pick { flex: 1; min-width: 0; height: auto; padding: 8px 10px; justify-content: flex-start; gap: 10px; text-align: left; }
.pick:hover:not(:disabled) { background: transparent; }
.copy { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
.copy strong { font-size: 13px; }
.copy small { font-size: 11.5px; }
.rm { flex: none; width: 28px; height: 28px; margin-right: 4px; color: var(--muted); }
.rm:hover:not(:disabled) { color: var(--del); }
</style>
