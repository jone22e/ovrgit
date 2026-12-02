<script setup lang="ts">
import { interfaceLocale } from '../i18n'
import { computed, onMounted, ref } from 'vue'
import { api, state } from '../store'
import { validateSkillInput, type LibrarySkill, type SharedSkill, type SkillInput } from '@shared/skills'
import Modal from './Modal.vue'
import Icon from './Icon.vue'
import AgentLogo from './AgentLogo.vue'

const emit = defineEmits<{ close: [] }>()
const rows = ref<LibrarySkill[]>([])
const selected = ref<SharedSkill | null>(null)
const search = ref('')
const busy = ref(false), error = ref(''), loading = ref(false), editing = ref(false)
const empty = (): SkillInput => ({ name: '', description: '', instructions: '', providers: ['codex', 'claude'], files: [] })
const draft = ref(empty())
const providerLabel = { codex: 'Codex', claude: 'Claude' }
const filtered = computed(() => rows.value.filter((s) => `${s.name} ${s.description} ${s.authorName}`.toLowerCase().includes(search.value.toLowerCase())))
const installed = computed(() => rows.value.find((s) => s.id === selected.value?.id))
const own = computed(() => selected.value?.authorId === state.ovseer?.user?.id)
const installHint = 'Contas únicas com instalação registrada, mesmo após desativar. Instalações antigas entram ao abrir a biblioteca no app atualizado.'
const installLabel = (count?: number) => count == null ? 'Contagem indisponível' : count === 1 ? '1 usuário instalou' : `${count.toLocaleString(interfaceLocale.value)} usuários instalaram`
const message = (e: unknown) => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
let request = 0
async function load() {
  loading.value = true
  error.value = ''
  try {
    rows.value = await api.skillsList()
    const current = rows.value.find((s) => s.id === selected.value?.id)
    if (!editing.value && current && current.version !== selected.value?.version) await pick(current.id)
  } catch (e) { error.value = message(e) }
  finally { loading.value = false }
}
async function pick(id: string) {
  const token = ++request
  editing.value = false
  selected.value = null
  error.value = ''
  try { const skill = await api.skillRead(id); if (token === request) selected.value = skill }
  catch (e) { if (token === request) error.value = message(e) }
}
function create() { request++; selected.value = null; draft.value = empty(); editing.value = true; error.value = '' }
function edit() {
  if (!selected.value || !own.value) return
  draft.value = structuredClone({ name: selected.value.name, description: selected.value.description, instructions: selected.value.instructions, providers: [...selected.value.providers], files: selected.value.files.map((f) => ({ ...f })) })
  editing.value = true
}
async function save() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const input = validateSkillInput(draft.value)
    selected.value = selected.value ? await api.skillUpdate(selected.value.id, input, selected.value.version) : await api.skillCreate(input)
    editing.value = false
    await load()
  } catch (e) { error.value = message(e) }
  finally { busy.value = false }
}
async function activate(enabled: boolean) {
  if (!selected.value || busy.value) return
  busy.value = true
  error.value = ''
  try { await api.skillEnable(selected.value.id, enabled); await load() }
  catch (e) { error.value = message(e) }
  finally { busy.value = false }
}
onMounted(() => { if (state.ovseer?.connected) void load() })
</script>

<template>
  <Modal :title="$t('Biblioteca de skills')" :width="960" show-close @close="emit('close')">
    <p class="intro muted">{{ $t('Skills compartilhadas com todos os usuários do Ovseer. Ative as que quiser usar com seus agentes neste computador.') }}</p>
    <template v-if="!state.ovseer?.connected">
      <p>{{ $t('Conecte sua conta do Ovseer para acessar a biblioteca.') }}</p>
      <button class="primary" @click="emit('close'); state.showSettings = true">{{ $t('Abrir configurações') }}</button>
    </template>
    <template v-else>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="library">
        <aside>
          <div class="tools">
            <label class="search-field"><Icon name="search" :size="15" aria-hidden="true" /><input v-model="search" type="search" :placeholder="$t('Buscar skill')" :aria-label="$t('Buscar skill')" /></label>
            <button class="ghost icon" :disabled="loading || busy" :title="$t('Atualizar biblioteca')" @click="load"><Icon name="refresh" :size="15" /></button>
          </div>
          <button class="primary" :disabled="busy" @click="create"><Icon name="plus" :size="14" /> {{ $t('Nova skill') }}</button>
          <small v-if="loading" class="muted">{{ $t('Carregando…') }}</small>
          <div class="catalog">
            <button v-for="s in filtered" :key="s.id" class="skill" :class="{ on: selected?.id === s.id }" :aria-pressed="selected?.id === s.id" :disabled="busy" @click="pick(s.id)">
              <span class="skill-main">
                <span class="skill-icon" aria-hidden="true"><Icon name="layers" :size="20" /></span>
                <span class="skill-copy"><strong>{{ s.name }} <Icon v-if="s.enabled" name="check" :size="12" /></strong><span class="skill-summary" :title="s.description">{{ s.description }}</span></span>
              </span>
              <span class="skill-meta">
                <small>{{ s.authorName }} {{ $t('· v') }}{{ s.version }}</small>
                <span class="providers" role="group" :aria-label="$t('IAs compatíveis')"><span v-for="p in s.providers" :key="p" class="provider" :title="$t('Compatível com {value1}', { value1: (providerLabel[p]) })"><AgentLogo :source="p" :size="12" aria-hidden="true" />{{ providerLabel[p] }}</span></span>
              </span>
              <small class="install-count" :title="installHint">{{ installLabel(s.installCount) }}</small>
            </button>
            <p v-if="!loading && !filtered.length" class="muted">{{ $t('Nenhuma skill encontrada.') }}</p>
          </div>
        </aside>
        <section>
          <form v-if="editing" @submit.prevent="save">
            <p class="public-note">{{ $t('Ao salvar, esta skill ficará visível para todos os usuários. Inclua somente conteúdo que possa ser compartilhado.') }}</p>
            <label>{{ $t('Nome') }}<input v-model="draft.name" type="text" required maxlength="64" :placeholder="$t('revisar-alteracoes')" :disabled="busy" /></label>
            <label>{{ $t('Quando usar') }}<textarea v-model="draft.description" required maxlength="500" rows="2" :disabled="busy" /></label>
            <fieldset :disabled="busy"><legend>{{ $t('Compatibilidade') }}</legend><label v-for="p in (['codex', 'claude'] as const)" :key="p" class="check"><input v-model="draft.providers" type="checkbox" :value="p" /><AgentLogo :source="p" :size="16" aria-hidden="true" />{{ providerLabel[p] }} CLI</label></fieldset>
            <label>{{ $t('Instruções') }}<textarea v-model="draft.instructions" required rows="12" class="instructions" :disabled="busy" :placeholder="$t('Descreva o procedimento e quando aplicá-lo…')" /></label>
            <details><summary>{{ $t('Arquivos de apoio (opcional)') }}</summary>
              <div v-for="(file, index) in draft.files" :key="index" class="support">
                <label>{{ $t('Caminho') }}<input v-model="file.path" type="text" :disabled="busy" :placeholder="$t('references/guia.md')" /></label>
                <label>{{ $t('Conteúdo') }}<textarea v-model="file.content" :disabled="busy" rows="5" class="instructions" /></label>
                <button type="button" class="ghost small" :disabled="busy" @click="draft.files.splice(index, 1)">{{ $t('Remover arquivo') }}</button>
              </div>
              <button type="button" class="small" :disabled="busy || draft.files.length >= 20" @click="draft.files.push({ path: 'references/', content: '' })">{{ $t('Adicionar arquivo') }}</button>
            </details>
            <div class="buttons"><button type="button" :disabled="busy" @click="editing = false">{{ $t('Cancelar') }}</button><button class="primary" :disabled="busy" type="submit">{{ busy ? $t('Salvando…') : $t('Salvar na biblioteca pública') }}</button></div>
          </form>
          <template v-else-if="selected">
            <div class="detail-head">
              <span class="skill-icon large" aria-hidden="true"><Icon name="layers" :size="27" /></span>
              <div class="detail-copy"><div class="detail-title"><h4>{{ selected.name }}</h4><button v-if="own" class="ghost small" :disabled="busy" @click="edit"><Icon name="pencil" :size="13" />{{ $t('Editar') }}</button></div><p class="detail-summary">{{ selected.description }}</p></div>
            </div>
            <small class="muted">{{ selected.authorName }} {{ $t('· versão') }} {{ selected.version }}</small>
            <small class="install-count" :title="installHint">{{ installLabel(installed?.installCount ?? selected.installCount) }}</small>
            <div class="providers" role="group" :aria-label="$t('IAs compatíveis')"><small class="muted">{{ $t('Funciona com') }}</small><span v-for="p in selected.providers" :key="p" class="provider" :title="$t('Compatível com {value1}', { value1: (providerLabel[p]) })"><AgentLogo :source="p" :size="14" aria-hidden="true" />{{ providerLabel[p] }}</span></div>
            <pre class="preview">{{ selected.instructions }}</pre>
            <details v-for="file in selected.files" :key="file.path"><summary>{{ file.path }}</summary><pre class="preview">{{ file.content }}</pre></details>
            <div class="buttons">
              <button v-if="installed?.enabled && installed.installedVersion !== selected.version" :disabled="busy" @click="activate(true)">{{ $t('Atualizar para v') }}{{ selected.version }}</button>
              <button :class="{ primary: !installed?.enabled }" :disabled="busy" @click="activate(!installed?.enabled)">{{ busy ? $t('Aguarde…') : installed?.enabled ? $t('Desativar neste computador') : $t('Ativar neste computador') }}</button>
            </div>
            <small v-if="installed?.enabled" class="muted">{{ $t('Versão instalada:') }} {{ installed.installedVersion }}{{ $t('. Disponível para novas execuções dos CLIs; agentes já abertos recebem a lista na próxima mensagem.') }}</small>
          </template>
          <p v-else class="muted empty">{{ $t('Escolha uma skill para consultar as instruções ou crie uma nova.') }}</p>
        </section>
      </div>
    </template>
  </Modal>
</template>

<style scoped>
.intro { margin: 0; font-size: 12.5px; }
.library { display: grid; grid-template-columns: 270px minmax(0, 1fr); gap: 20px; min-height: 420px; }
aside, section, form { min-width: 0; display: flex; flex-direction: column; gap: 12px; }
aside { border-right: 1px solid var(--border); padding-right: 16px; }
.tools { display: flex; align-items: center; gap: 8px; }
.tools > button { flex: none; }
.search-field { display: flex; flex-direction: row; align-items: center; flex: 1; min-width: 0; height: 34px; gap: 8px; padding: 0 10px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); color: var(--muted); cursor: text; transition: border-color 0.12s, box-shadow 0.12s; }
.search-field:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.search-field input { appearance: none; min-width: 0; width: 100%; padding: 0; border: 0; outline: none; background: transparent; color: var(--text); font-size: 12.5px; user-select: text; }
.search-field input::placeholder { color: var(--muted); opacity: 1; }
.catalog { max-height: 58vh; overflow: auto; display: flex; flex-direction: column; gap: 5px; }
.skill { display: flex; flex-direction: column; align-items: stretch; gap: 5px; text-align: left; height: auto; padding: 10px; white-space: normal; }
.skill strong { display: flex; align-items: center; justify-content: space-between; font-size: 12.5px; }
.skill-main { display: flex; align-items: flex-start; gap: 10px; min-width: 0; }
.skill-icon { display: inline-grid; place-items: center; width: 36px; height: 36px; flex: none; border: 1px solid var(--border); border-radius: 9px; background: var(--panel-2); color: var(--text); }
.skill-icon.large { width: 54px; height: 54px; border-radius: 12px; }
.skill-copy { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.skill-copy strong { overflow-wrap: anywhere; gap: 5px; }
.skill-summary { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; font-size: 12px; line-height: 1.45; color: var(--muted); font-weight: 400; }
.skill-meta { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.skill-meta small { font-size: 10.5px; color: var(--muted); font-weight: 400; }
.install-count { color: var(--muted); font-size: 11px; font-weight: 400; }
.providers { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 5px; }
.provider { display: inline-flex; align-items: center; gap: 4px; padding: 3px 5px; border: 1px solid var(--border); border-radius: 5px; color: var(--muted); font-size: 10.5px; font-weight: 400; line-height: 1; white-space: nowrap; }
.skill.on { border-color: var(--accent); background: var(--accent-soft); }
.skill.on .skill-icon { color: var(--accent); }
.detail-head, .buttons { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.detail-head { align-items: flex-start; flex-wrap: nowrap; gap: 14px; }
.detail-copy { display: flex; flex-direction: column; gap: 5px; flex: 1; min-width: 0; }
.detail-title { display: flex; align-items: flex-start; gap: 8px; }
.detail-title h4 { margin: 0; flex: 1; font-size: 18px; overflow-wrap: anywhere; }
.detail-title button { flex: none; }
.detail-summary { color: var(--muted); line-height: 1.5; }
section p { margin: 0; font-size: 13px; }
label { display: flex; flex-direction: column; gap: 5px; font-size: 12px; }
label input, textarea { width: 100%; }
fieldset { display: flex; gap: 16px; border: 1px solid var(--border); border-radius: 8px; }
.check { flex-direction: row; align-items: center; }
.check input { width: auto; }
.instructions, .preview { font-family: var(--mono); font-size: 12px; line-height: 1.5; }
.preview { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; max-height: 38vh; overflow: auto; padding: 12px; background: var(--bg); border-radius: 8px; }
.public-note { color: var(--muted); font-size: 12px; }
.support { display: flex; flex-direction: column; gap: 8px; margin: 12px 0; }
.empty { padding: 32px 16px; }
summary { cursor: pointer; font-size: 12px; margin-bottom: 8px; }
@media (max-width: 700px) { .library { grid-template-columns: 1fr; } aside { border-right: 0; padding-right: 0; } .catalog { max-height: 180px; } }
</style>
