<script setup lang="ts">
import { t as translate } from '../i18n'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { Service, ServiceState } from '@shared/types'
import type { ImportedService, ServicesFile } from '@shared/servicesShare'
import { api, openTerminalTab, saveSettings, state, toast } from '../store'
import Icon from './Icon.vue'
import Modal from './Modal.vue'

/**
 * Serviços em segundo plano: comandos que ficam rodando (encaminhamento de porta da AWS, `npm run dev` numa
 * pasta…), com nome, play/stop e um terminal em janela própria, aberto só quando pedido.
 */
const emit = defineEmits<{ close: [] }>()
const services = computed(() => state.settings?.services ?? [])
const states = ref<ServiceState[]>([])
const stateOf = (id: string) => states.value.find((s) => s.id === id)
const busy = ref<string | null>(null)

// formulário (novo ou edição)
const editing = ref<Service | null>(null)
const name = ref('')
const command = ref('')
const cwd = ref('')
const autostart = ref(false)
const nameEl = ref<HTMLInputElement>()
const canSave = computed(() => !!name.value.trim() && !!command.value.trim())
const plain = (list: Service[]): Service[] => JSON.parse(JSON.stringify(list))

function openNew() {
  importing.value = null
  editing.value = { id: '', name: '', command: '', cwd: state.repo?.root ?? '' }
  name.value = ''
  command.value = ''
  cwd.value = state.repo?.root ?? ''
  autostart.value = false
  setTimeout(() => nameEl.value?.focus(), 50)
}
function openEdit(s: Service) {
  importing.value = null
  editing.value = s
  name.value = s.name
  command.value = s.command
  cwd.value = s.cwd
  autostart.value = !!s.autostart
  setTimeout(() => nameEl.value?.focus(), 50)
}
async function pickFolder() {
  const p = await api.pickFolder(cwd.value || state.repo?.root || '')
  if (p) cwd.value = p
}
async function save() {
  if (!editing.value || !canSave.value) return
  const item: Service = { id: editing.value.id || crypto.randomUUID(), name: name.value.trim(), command: command.value.trim(), cwd: cwd.value.trim(), autostart: autostart.value || undefined }
  const list = services.value.some((s) => s.id === item.id) ? services.value.map((s) => (s.id === item.id ? item : s)) : [...services.value, item]
  // cópia simples: os itens vindos do estado são proxies reativos, que a IPC não consegue clonar
  await saveSettings({ services: plain(list) })
  editing.value = null
  await load()
}
/** Liga ou desliga o início automático direto na lista */
async function toggleAuto(s: Service) {
  await saveSettings({ services: plain(services.value.map((x) => (x.id === s.id ? { ...x, autostart: !x.autostart || undefined } : x))) })
}
async function remove(s: Service) {
  if (stateOf(s.id)?.status === 'running') await api.serviceStop(s.id)
  await saveSettings({ services: plain(services.value.filter((x) => x.id !== s.id)) })
  await load()
}

const errText = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

// exportação: o usuário marca quais serviços vão para o arquivo (todos marcados de início)
const exporting = ref<Set<string> | null>(null)
const exportCount = computed(() => services.value.filter((s) => exporting.value?.has(s.id)).length)
function startExport() {
  editing.value = null
  importing.value = null
  exporting.value = new Set(services.value.map((s) => s.id))
}
function toggleExport(id: string) {
  const set = exporting.value
  if (set && !set.delete(id)) set.add(id)
}
function toggleExportAll() {
  exporting.value = new Set(exportCount.value === services.value.length ? [] : services.value.map((s) => s.id))
}
/** Exporta os serviços marcados para um arquivo sem caminhos deste computador (pasta = repositório + caminho dentro dele) */
async function confirmExport() {
  if (!exporting.value || !exportCount.value) return
  try {
    const r = await api.servicesExport(services.value.filter((s) => exporting.value!.has(s.id)).map((s) => s.id))
    if (r) exporting.value = null
    if (r) toast(translate('{value1} {value2}. Antes de compartilhar, confira se os comandos não têm senhas.', { value1: r.count, value2: (r.count === 1 ? 'serviço exportado' : 'serviços exportados') }))
  } catch (e) {
    toast(errText(e))
  }
}

// importação: o arquivo traz repositório + caminho; aqui o usuário confere as pastas deste computador antes de entrar.
// Só entra serviço cuja pasta foi encontrada: os projetos do app, os repositórios achados no disco e, para o que
// sobrar, os que a IA reconhecer entre os repositórios do computador.
const importing = ref<{ file: ServicesFile; root: string; items: ImportedService[]; picked: boolean[]; searching: boolean; aiNote: string } | null>(null)
const importCount = computed(() => importing.value?.picked.filter(Boolean).length ?? 0)
const canImport = (i: ImportedService) => i.exists && !i.duplicate
let importRun = 0
async function startImport() {
  try {
    const r = await api.servicesImportPick()
    if (!r) return
    editing.value = null
    importing.value = { file: r.file, root: r.root, items: [], picked: [], searching: false, aiNote: '' }
    await resolveImport()
  } catch (e) {
    toast(errText(e))
  }
}
async function resolveImport() {
  const im = importing.value
  if (!im) return
  const run = ++importRun
  const file = JSON.parse(JSON.stringify(im.file)) as ServicesFile
  const show = (items: ImportedService[]) => {
    im.items = items
    im.picked = items.map(canImport)
  }
  im.aiNote = ''
  try {
    show(await api.servicesImportResolve(file, im.root.trim()))
    const missing = () => new Set(im.items.filter((i) => !i.exists && i.repo).map((i) => i.repo)).size
    if (!missing()) return
    // repositórios que não estão onde se esperava: a IA procura entre os que existem no computador
    im.searching = true
    try {
      const found = await api.servicesImportLocate(file, im.root.trim())
      if (run !== importRun || importing.value !== im) return
      if (Object.keys(found).length) show(await api.servicesImportResolve(file, im.root.trim(), found))
      const left = missing()
      if (left) im.aiNote = `${left === 1 ? '1 repositório não foi encontrado' : `${left} repositórios não foram encontrados`} neste computador. Os serviços dele${left === 1 ? '' : 's'} não serão importados; escolha outra pasta ou clone o repositório e importe de novo.`
    } catch (e) {
      if (run === importRun) im.aiNote = `Não foi possível procurar com a IA (${errText(e)}). Os serviços sem pasta não serão importados.`
    } finally {
      if (run === importRun) im.searching = false
    }
  } catch (e) {
    toast(errText(e))
  }
}
async function pickImportRoot() {
  const im = importing.value
  if (!im) return
  const p = await api.pickFolder(im.root || state.repo?.root || '')
  if (!p) return
  im.root = p
  await resolveImport()
}
async function confirmImport() {
  const im = importing.value
  if (!im || !importCount.value) return
  const add: Service[] = im.items.filter((it, i) => im.picked[i] && it.exists).map((i) => ({ id: crypto.randomUUID(), name: i.name, command: i.command, cwd: i.cwd }))
  await saveSettings({ services: plain([...services.value, ...add]) })
  importing.value = null
  toast(`${add.length} ${add.length === 1 ? 'serviço importado' : 'serviços importados'}`)
  await load()
}

async function start(s: Service) {
  busy.value = s.id
  try {
    await api.serviceStart(s.id)
  } catch (e) {
    toast(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
  } finally {
    busy.value = null
  }
}
async function stop(s: Service) {
  busy.value = s.id
  try {
    await api.serviceStop(s.id)
  } finally {
    busy.value = null
  }
}
/** Terminal do serviço: nasce acoplado, como aba do painel (lá dá para desacoplar numa janela) */
function openTerminal(s: Service) {
  emit('close')
  openTerminalTab({ kind: 'service', serviceId: s.id })
}

const since = (ms?: number) => {
  if (!ms) return ''
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (s < 60) return `${s} s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h`
}
const firstLine = (cmd: string) => cmd.split('\n')[0].replace(/\\\s*$/, '').trim()

async function load() {
  states.value = await api.servicesStates().catch(() => [])
}
const offs: (() => void)[] = []
onMounted(() => {
  load()
  offs.push(api.onServicesChanged((s) => (states.value = s)))
  if (!services.value.length) openNew()
})
onUnmounted(() => offs.forEach((f) => f()))
</script>

<template>
  <Modal :title="$t('Serviços')" :width="720" @close="emit('close')">

    <div v-if="editing" class="form">
      <h6>{{ editing.id ? $t('Editar serviço') : $t('Novo serviço') }}</h6>
      <div class="field">
        <label for="svc-name">{{ $t('Nome') }}</label>
        <input id="svc-name" ref="nameEl" v-model="name" type="text" :placeholder="$t('ex.: Postgres de produção (túnel)')" maxlength="80" />
      </div>
      <div class="field">
        <label for="svc-cmd">{{ $t('Comando') }}</label>
        <textarea id="svc-cmd" v-model="command" class="mono" rows="4" spellcheck="false" :placeholder="$t('ex.: npm run dev ou aws ssm start-session --target i-… --document-name AWS-StartPortForwardingSessionToRemoteHost --parameters \'…\'')" />
        <p class="faint hint">{{ $t('Roda no seu shell de login (com o PATH do nvm, brew etc.). Pode ter várias linhas.') }}</p>
      </div>
      <div class="field">
        <label for="svc-cwd">{{ $t('Pasta') }}</label>
        <div class="row">
          <input id="svc-cwd" v-model="cwd" type="text" class="mono" :placeholder="$t('vazio: sua pasta de usuário')" spellcheck="false" />
          <button type="button" @click="pickFolder">{{ $t('Escolher…') }}</button>
        </div>
      </div>
      <label class="check">
        <input v-model="autostart" type="checkbox" />
        <span>{{ $t('Iniciar sozinho ao abrir o app') }}</span>
      </label>
      <div class="form-acts">
        <button type="button" class="ghost" @click="editing = null">{{ $t('Cancelar') }}</button>
        <button type="button" class="primary" :disabled="!canSave" @click="save">{{ editing.id ? $t('Salvar') : $t('Adicionar') }}</button>
      </div>
    </div>

    <div v-if="importing" class="form">
      <h6>{{ $t('Importar serviços') }}</h6>
      <div class="field">
        <label for="svc-root">{{ $t('Pasta dos seus repositórios') }}</label>
        <div class="row">
          <input id="svc-root" v-model="importing.root" type="text" class="mono" spellcheck="false" @change="resolveImport" />
          <button type="button" @click="pickImportRoot">{{ $t('Escolher…') }}</button>
        </div>
        <p class="faint hint">{{ $t('Os repositórios são procurados nesta pasta, entre os projetos do Ovseer e no seu computador; a IA ajuda a reconhecer os que tiverem outro nome. Só entra o serviço cuja pasta for encontrada.') }}</p>
      </div>
      <div class="imp-list">
        <label v-for="(it, i) in importing.items" :key="i" class="imp-item" :class="{ off: !it.exists }">
          <input v-model="importing.picked[i]" type="checkbox" :disabled="!it.exists" />
          <span class="text">
            <span class="line">
              <strong class="ellipsis">{{ it.name }}</strong>
              <small v-if="!it.exists && importing.searching" class="faint">{{ $t('procurando…') }}</small>
              <small v-else-if="!it.exists" class="imp-warn">{{ $t('pasta não encontrada · não será importado') }}</small>
              <small v-else-if="it.duplicate" class="faint">{{ $t('já existe') }}</small>
              <small v-else-if="it.via === 'ai'" class="ok">{{ $t('encontrado pela IA') }}</small>
              <small v-else-if="it.via === 'project'" class="ok">{{ $t('repositório encontrado') }}</small>
            </span>
            <small class="mono faint ellipsis" :title="it.cwd">{{ it.cwd || $t('sua pasta de usuário') }}</small>
          </span>
        </label>
      </div>
      <p v-if="importing.searching" class="faint hint imp-status"><span class="imp-spin" /> {{ $t('Procurando com a IA os repositórios que faltam…') }}</p>
      <p v-else-if="importing.aiNote" class="hint imp-warn">{{ importing.aiNote }}</p>
      <div class="form-acts">
        <button type="button" class="ghost" @click="importing = null">{{ $t('Cancelar') }}</button>
        <button type="button" class="primary" :disabled="!importCount || importing.searching" @click="confirmImport">{{ $t('Importar') }} {{ importCount || '' }}</button>
      </div>
    </div>

    <div v-if="exporting" class="form">
      <h6>{{ $t('Exportar serviços') }}</h6>
      <div class="imp-list">
        <label v-for="s in services" :key="s.id" class="imp-item">
          <input type="checkbox" :checked="exporting.has(s.id)" @change="toggleExport(s.id)" />
          <span class="text">
            <span class="line"><strong class="ellipsis">{{ s.name }}</strong></span>
            <small class="mono faint ellipsis" :title="s.command">{{ firstLine(s.command) }}</small>
          </span>
        </label>
      </div>
      <p class="faint hint">{{ $t('O arquivo leva o nome, o comando e a pasta (relativa ao repositório) de cada serviço marcado. Confira se os comandos não têm senhas.') }}</p>
      <div class="form-acts">
        <button type="button" class="ghost exp-all" @click="toggleExportAll">{{ exportCount === services.length ? $t('Desmarcar todos') : $t('Marcar todos') }}</button>
        <button type="button" class="ghost" @click="exporting = null">{{ $t('Cancelar') }}</button>
        <button type="button" class="primary" :disabled="!exportCount" @click="confirmExport">{{ $t('Exportar') }} {{ exportCount || '' }}</button>
      </div>
    </div>

    <div v-if="services.length && !exporting" class="list">
      <div v-for="s in services" :key="s.id" class="item" :class="stateOf(s.id)?.status">
        <span class="dot" :class="stateOf(s.id)?.status" />
        <div class="text">
          <div class="line">
            <strong class="ellipsis">{{ s.name }}</strong>
            <small v-if="s.autostart" class="auto" :title="$t('Inicia sozinho ao abrir o app')">{{ $t('auto') }}</small>
            <small v-if="stateOf(s.id)?.status === 'running'" class="ok">{{ $t('rodando há') }} {{ since(stateOf(s.id)?.startedAt) }}</small>
            <small v-else-if="stateOf(s.id)?.status === 'exited'" :class="stateOf(s.id)?.exitCode ? 'bad' : 'faint'">
              {{ stateOf(s.id)?.exitCode ? $t('saiu com código {value1}', { value1: (stateOf(s.id)?.exitCode) }) : $t('encerrado') }}
            </small>
            <small v-else class="faint">{{ $t('parado') }}</small>
          </div>
          <small class="mono faint ellipsis" :title="s.command">{{ stateOf(s.id)?.lastLine || firstLine(s.command) }}</small>
        </div>
        <!-- portas detectadas: em destaque; as de HTTP abrem no navegador -->
        <span v-if="stateOf(s.id)?.ports?.length" class="ports">
          <button v-for="p in stateOf(s.id)!.ports" :key="p" type="button" class="port" :title="$t('Porta {value1} em escuta · abrir http://localhost:{value2}', { value1: (p), value2: (p) })" @click="api.openExternal(`http://localhost:${p}`)">
            :{{ p }}
          </button>
        </span>
        <span class="acts">
          <button v-if="stateOf(s.id)?.status === 'running'" type="button" class="ghost icon" :title="$t('Parar')" :disabled="busy === s.id" @click="stop(s)"><Icon name="stop" :size="14" /></button>
          <button v-else type="button" class="ghost icon play" :title="$t('Iniciar')" :disabled="busy === s.id" @click="start(s)"><Icon name="play" :size="14" /></button>
          <button type="button" class="ghost icon" :title="$t('Ver o terminal do serviço (aba no painel; dá para desacoplar lá)')" @click="openTerminal(s)"><Icon name="terminal" :size="14" /></button>
          <button type="button" class="ghost icon zap" :class="{ on: s.autostart }" :title="s.autostart ? $t('Inicia sozinho ao abrir o app (clique para desligar)') : $t('Iniciar sozinho ao abrir o app')" @click="toggleAuto(s)"><Icon name="zap" :size="13" /></button>
          <button type="button" class="ghost icon" :title="$t('Editar')" @click="openEdit(s)"><Icon name="pencil" :size="13" /></button>
          <button type="button" class="ghost icon" :title="$t('Remover')" @click="remove(s)"><Icon name="trash" :size="13" /></button>
        </span>
      </div>
    </div>
    <p v-else-if="!editing && !importing" class="faint none">{{ $t('Nenhum serviço ainda.') }}</p>

    <template #footer>
      <button v-if="!editing && !importing && !exporting" type="button" @click="openNew"><Icon name="plus" :size="13" /> {{ $t('Adicionar serviço') }}</button>
      <!-- importar aparece também no formulário de "novo serviço" (é o que abre para quem ainda não tem nenhum) -->
      <button v-if="!importing && !exporting && !editing?.id" type="button" class="ghost" :title="$t('Importar serviços de um arquivo exportado; as pastas são trocadas pelas deste computador')" @click="startImport">{{ $t('Importar…') }}</button>
      <button v-if="!editing && !importing && !exporting && services.length" type="button" class="ghost" :title="$t('Escolher quais serviços exportar para um arquivo, com as pastas relativas aos repositórios')" @click="startExport">{{ $t('Exportar…') }}</button>
      <span class="spacer" />
      <button type="button" class="ghost" @click="emit('close')">{{ $t('Fechar') }}</button>
    </template>
  </Modal>
</template>

<style scoped>
.form { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px 14px; margin-bottom: 14px; border: 1px solid var(--border); border-radius: 12px; background: var(--panel-2); }
.form h6 { margin: 0 0 2px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--faint); }
.field { display: flex; flex-direction: column; gap: 5px; }
.check { display: flex; align-items: center; gap: 8px; font-size: 12.5px; cursor: pointer; }
.auto { font-size: 10.5px; padding: 0 5px; border-radius: 4px; color: var(--accent); background: var(--accent-soft); font-weight: 600; }
.acts .zap.on { color: var(--accent); }
.field label { font-size: 12px; color: var(--muted); }
.field textarea { resize: vertical; min-height: 72px; font-size: 12.5px; }
.hint { margin: 0; font-size: 11.5px; }
.row { display: flex; gap: 8px; }
.row input { flex: 1; min-width: 0; }
.form-acts { display: flex; justify-content: flex-end; gap: 8px; }
.imp-list { display: flex; flex-direction: column; gap: 1px; max-height: 260px; overflow-y: auto; margin: 0 -6px; }
.imp-item { display: flex; align-items: center; gap: 10px; padding: 6px; border-radius: 8px; cursor: pointer; }
.imp-item:hover { background: var(--hover); }
.imp-item.off { cursor: default; }
.imp-item.off strong { color: var(--muted); }
.imp-warn { color: var(--mod); }
.exp-all { margin-right: auto; }
.imp-status { display: flex; align-items: center; gap: 8px; }
.imp-spin { width: 12px; height: 12px; border-radius: 50%; border: 2px solid var(--border); border-top-color: var(--accent); animation: imp-turn 0.8s linear infinite; flex: none; }
@keyframes imp-turn { to { transform: rotate(360deg); } }
.list { display: flex; flex-direction: column; gap: 2px; }
.item { display: flex; align-items: center; gap: 12px; padding: 8px 10px; border-radius: 10px; }
.item:hover { background: var(--hover); }
.dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--faint); opacity: 0.5; }
.dot.running { background: var(--add); opacity: 1; box-shadow: 0 0 0 3px color-mix(in srgb, var(--add) 25%, transparent); }
.dot.exited { background: var(--mod); opacity: 1; }
.text { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.line { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.line strong { font-size: 13.5px; }
.text small { font-size: 12px; }
.ok { color: var(--add); }
.bad { color: var(--del); }
.ports { display: inline-flex; gap: 4px; flex: none; }
.port {
  height: 24px; padding: 0 9px; border-radius: 999px; font-family: var(--mono); font-size: 12px; font-weight: 700;
  color: var(--add); background: color-mix(in srgb, var(--add) 14%, transparent); border: 1px solid color-mix(in srgb, var(--add) 40%, transparent);
}
.port:hover { background: color-mix(in srgb, var(--add) 24%, transparent); }
.acts { display: inline-flex; gap: 2px; flex: none; }
.acts .icon { width: 28px; height: 28px; color: var(--muted); }
.acts .icon:hover { color: var(--text); }
.acts .play { color: var(--add); }
.none { margin: 20px 0; text-align: center; font-size: 12.5px; }
.spacer { flex: 1; }
</style>
