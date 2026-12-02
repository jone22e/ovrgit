<script setup lang="ts">
import { t as translate, count } from '../i18n'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { AwsStatus, Service, ServiceState } from '@shared/types'
import { api, openTerminalTab, state, toast } from '../store'
import { restartRunningServices } from '../serviceActions'
import Icon from './Icon.vue'

/**
 * Ícone dos serviços na barra do topo: contador dos ativos e um menu com play/stop, portas e terminal.
 * A conexão com a AWS (aws login) é uma linha fixa no topo do menu: entrar abre o navegador, parar encerra a sessão.
 */
const open = ref(false)
const root = ref<HTMLElement>()
const query = ref('')
const searchEl = ref<HTMLInputElement>()
const plain = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const states = ref<ServiceState[]>([])
const busy = ref<string | null>(null)
const services = computed(() => state.settings?.services ?? [])
const stateOf = (id: string) => states.value.find((s) => s.id === id)
const portsOf = (id: string) => stateOf(id)?.ports ?? []
const running = computed(() => services.value.filter((s) => stateOf(s.id)?.status === 'running'))
const external = computed(() => states.value.flatMap((s) => (s.externalPids ?? []).map((pid) => ({ id: s.id, name: services.value.find((item) => item.id === s.id)?.name ?? 'Túnel SSM', pid }))))
/** Ativos primeiro, depois os outros na ordem cadastrada; a busca filtra por nome, porta ou comando */
const ordered = computed(() => {
  const all = [...running.value, ...services.value.filter((s) => stateOf(s.id)?.status !== 'running')]
  const words = plain(query.value).split(/\s+/).filter(Boolean)
  if (!words.length) return all
  return all.filter((s) => {
    const hay = plain(`${s.name} ${s.command} ${(stateOf(s.id)?.ports ?? []).map((p) => `:${p}`).join(' ')}`)
    return words.every((w) => hay.includes(w))
  })
})
// ---------- AWS: linha fixa no topo ----------
const aws = ref<AwsStatus | null>(null)
const awsLoading = ref(false)
const awsBusy = ref<'login' | 'logout' | null>(null)
const now = ref(Date.now())
async function loadAws() {
  awsLoading.value = true
  aws.value = await api.awsStatus().catch(() => aws.value)
  awsLoading.value = false
  now.value = Date.now()
}
const awsOk = computed(() => !!aws.value?.session?.ok)
/** Chaves fixas não têm "entrar": a sessão vale enquanto as chaves valerem */
const awsCanLogin = computed(() => !!aws.value?.installed && !!aws.value.profile && aws.value.auth !== 'static')
const awsLine = computed(() => {
  const a = aws.value
  if (!a) return awsLoading.value ? 'verificando…' : ''
  if (!a.installed) return 'AWS CLI não instalado'
  if (!a.profile) return 'nenhum perfil configurado'
  if (awsBusy.value === 'login') return 'aguardando o login no navegador…'
  const s = a.session
  if (s?.ok) {
    const who = s.arn.replace(/^arn:aws:(sts|iam)::\d+:(assumed-role|user|role)\//, '').split('/').pop()
    let left = ''
    if (s.expiresAt) {
      const ms = s.expiresAt - now.value
      const h = Math.floor(ms / 3600_000)
      const m = Math.max(0, Math.round((ms % 3600_000) / 60_000))
      left = ms <= 0 ? ' · expirada' : h ? ` · expira em ${h} h ${m} min` : ` · expira em ${m} min`
    }
    return `${a.profile} · ${who}${left}`
  }
  return `${a.profile} · desconectado`
})
const cleanErr = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
async function awsLogin() {
  if (!aws.value || awsBusy.value) return
  awsBusy.value = 'login'
  try {
    aws.value = await api.awsLogin(aws.value.profile)
    if (aws.value.session?.ok) toast(translate('Conectado à AWS.'))
  } catch (e) {
    toast(cleanErr(e))
  } finally {
    awsBusy.value = null
  }
}
async function awsLogout() {
  if (!aws.value || awsBusy.value) return
  awsBusy.value = 'logout'
  try {
    aws.value = await api.awsLogout(aws.value.profile)
  } catch (e) {
    toast(cleanErr(e))
  } finally {
    awsBusy.value = null
  }
}
/** Abre Configurações já na seção AWS (instalar o CLI, trocar de perfil, acompanhar a sessão) */
function awsSettings() {
  open.value = false
  localStorage.setItem('ovseer.settings.section', 'aws')
  state.showSettings = true
}

function toggle() {
  open.value = !open.value
  if (!open.value) return
  loadAws()
  query.value = ''
  setTimeout(() => searchEl.value?.focus(), 30)
}

async function start(s: Service) {
  if (bulkBusy.value || busy.value) return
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
  if (bulkBusy.value || busy.value) return
  busy.value = s.id
  try {
    await api.serviceStop(s.id)
  } finally {
    busy.value = null
  }
}
const endingExternal = ref<number | null>(null)
async function terminateExternal(id: string, pid: number) {
  if (endingExternal.value !== null) return
  endingExternal.value = pid
  try {
    await api.serviceTerminateExternal(id, pid)
    toast(translate('Encerramento solicitado para o túnel externo PID {value1}.', { value1: pid }))
  } catch (e) {
    toast(cleanErr(e))
  } finally {
    endingExternal.value = null
  }
}
/** Parados (ou encerrados): os que o "Iniciar todos" sobe, um de cada vez, na ordem cadastrada */
const stopped = computed(() => services.value.filter((s) => stateOf(s.id)?.status !== 'running'))
const startingAll = ref(false)
async function startAll() {
  if (bulkBusy.value || busy.value) return
  startingAll.value = true
  const failed: string[] = []
  for (const s of [...stopped.value]) {
    try {
      await api.serviceStart(s.id)
    } catch {
      failed.push(s.name)
    }
  }
  startingAll.value = false
  if (failed.length) toast(translate('Não deu para iniciar: {value1}', { value1: failed.join(', ') }))
}
/** "Interromper todos": só os serviços locais; a conexão com a AWS fica como está */
const stoppingAll = ref(false)
async function stopAll() {
  if (bulkBusy.value || busy.value) return
  stoppingAll.value = true
  for (const s of [...running.value]) await api.serviceStop(s.id).catch(() => undefined)
  stoppingAll.value = false
}
const restartingAll = ref(false)
const bulkBusy = computed(() => startingAll.value || stoppingAll.value || restartingAll.value)
async function restartAll() {
  if (bulkBusy.value || busy.value) return
  restartingAll.value = true
  try {
    const failed = await restartRunningServices(api, [...services.value])
    if (failed.length) toast(translate('Não deu para reiniciar: {value1}', { value1: failed.join(', ') }))
  } catch (e) {
    toast(cleanErr(e))
  } finally {
    restartingAll.value = false
  }
}
function manage() {
  open.value = false
  state.showServices = true
}

const onDoc = (e: MouseEvent) => {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false
}
const offs: (() => void)[] = []
onMounted(async () => {
  document.addEventListener('mousedown', onDoc)
  states.value = await api.servicesStates().catch(() => [])
  offs.push(api.onServicesChanged((s) => (states.value = s)))
  offs.push(api.onAwsChanged((s) => (aws.value = s)))
})
onUnmounted(() => {
  document.removeEventListener('mousedown', onDoc)
  offs.forEach((f) => f())
})
</script>

<template>
  <div ref="root" class="services nodrag">
    <button class="ghost icon" :class="{ on: open, live: running.length, warning: external.length }" :title="external.length ? $t('{value1} túnel(is) SSM fora do Ovseer', { value1: (external.length) }) : running.length ? count(running.length, 'serviço rodando', 'serviços rodando') : $t('Serviços')" @click="toggle">
      <Icon name="server" />
      <span v-if="external.length" class="count alert-count">{{ external.length }}</span>
      <span v-else-if="running.length" class="count">{{ running.length }}</span>
    </button>
    <div v-if="open" class="menu">
      <div class="head">
        <strong>{{ $t('Serviços') }}</strong>
        <span class="head-right">
          <button type="button" class="ghost icon bulk-action start-all" :disabled="bulkBusy || !!busy || !stopped.length" :aria-label="$t('Iniciar todos')" :title="startingAll ? $t('Iniciando…') : $t('Iniciar todos: {value1} serviços parados', { value1: (stopped.length) })" @click="startAll">
            <span v-if="startingAll" class="spinner" />
            <Icon v-else name="play" :size="13" />
          </button>
          <button type="button" class="ghost icon bulk-action restart-all" :disabled="bulkBusy || !!busy || !running.length" :aria-label="$t('Reiniciar os ligados')" :title="restartingAll ? $t('Reiniciando…') : $t('Reiniciar os {value1} serviços ligados', { value1: (running.length) })" @click="restartAll">
            <span v-if="restartingAll" class="spinner" />
            <Icon v-else name="refresh" :size="13" />
          </button>
          <button type="button" class="ghost icon bulk-action stop-all" :disabled="bulkBusy || !!busy || !running.length" :aria-label="$t('Interromper todos')" :title="stoppingAll ? $t('Interrompendo…') : $t('Interromper todos: {value1} serviços rodando (a AWS fica como está)', { value1: (running.length) })" @click="stopAll">
            <span v-if="stoppingAll" class="spinner" />
            <Icon v-else name="stop" :size="13" />
          </button>
          <small class="faint">{{ running.length ? $t('{value1} rodando', { value1: (running.length) }) : $t('nenhum rodando') }}</small>
        </span>
      </div>
      <template v-if="external.length">
        <h6 class="sec alert-heading">{{ $t('Túneis fora do Ovseer') }}</h6>
        <div v-for="item in external.slice(0, 4)" :key="`${item.id}-${item.pid}`" class="row external-row">
          <span class="dot exited" />
          <span class="name ellipsis" :title="$t('{value1} · PID {value2}', { value1: (item.name), value2: (item.pid) })">{{ item.name }}</span>
          <small class="side faint">PID {{ item.pid }}</small>
          <button type="button" class="ghost end-external" :disabled="endingExternal !== null" @click="terminateExternal(item.id, item.pid)">{{ $t('Encerrar') }}</button>
        </div>
        <small v-if="external.length > 4" class="faint extra-external">+{{ external.length - 4 }} {{ $t('outros processos') }}</small>
      </template>
      <!-- busca no topo, acima da conta; filtra os serviços locais -->
      <label v-if="services.length > 3" class="search">
        <Icon name="search" :size="12" class="faint" />
        <input ref="searchEl" v-model="query" type="text" :placeholder="$t('Buscar por nome, porta ou comando')" spellcheck="false" @keydown.esc="open = false" />
      </label>
      <!-- versão compacta: uma linha por item; à direita, o estado ou as portas (links) e as ações -->
      <h6 class="sec">{{ $t('Conta') }}</h6>
      <div class="row aws" :class="{ running: awsOk }">
        <span class="dot" :class="awsOk ? 'running' : aws?.installed && aws.profile ? 'exited' : ''" />
        <span class="name ellipsis">AWS</span>
        <small class="side faint ellipsis" :title="aws?.session && !aws.session.ok ? aws.session.error : awsLine">{{ awsLine || $t('conexão com a AWS') }}</small>
        <span v-if="awsBusy === 'login'" class="spinner" />
        <button v-if="awsBusy === 'login'" type="button" class="ghost icon small" :title="$t('Cancelar o login')" @click="api.awsCancelLogin()"><Icon name="x" :size="12" /></button>
        <button v-else-if="awsOk && awsCanLogin" type="button" class="ghost icon small" :title="$t('Encerrar a sessão da AWS')" :disabled="!!awsBusy" @click="awsLogout"><Icon name="stop" :size="12" /></button>
        <button v-else-if="awsCanLogin" type="button" class="ghost icon small play" :title="$t('Entrar na AWS (abre o navegador)')" :disabled="!!awsBusy" @click="awsLogin"><Icon name="play" :size="12" /></button>
        <button type="button" class="ghost icon small" :title="$t('Configurações da AWS')" @click="awsSettings"><Icon name="settings" :size="12" /></button>
      </div>
      <h6 class="sec">{{ $t('Serviços locais') }}</h6>
      <div class="rows">
      <p v-if="!services.length" class="faint none">{{ $t('Nenhum serviço cadastrado.') }}</p>
      <p v-else-if="!ordered.length" class="faint none">{{ $t('Nenhum serviço com esse nome.') }}</p>
      <div v-for="s in ordered" :key="s.id" class="row" :class="stateOf(s.id)?.status">
        <span class="dot" :class="stateOf(s.id)?.status" />
        <span class="name ellipsis" :title="s.command">{{ s.name }}</span>
        <!-- portas: links para http://localhost:porta -->
        <span v-if="portsOf(s.id).length" class="side ports">
          <a v-for="p in portsOf(s.id).slice(0, 3)" :key="p" class="port" href="#" :title="$t('Abrir http://localhost:{value1}', { value1: (p) })" @click.prevent="api.openExternal(`http://localhost:${p}`)">:{{ p }}</a>
          <small v-if="portsOf(s.id).length > 3" class="faint" :title="portsOf(s.id).slice(3).map((p) => `:${p}`).join(' ')">+{{ portsOf(s.id).length - 3 }}</small>
        </span>
        <small v-else class="side faint ellipsis" :title="stateOf(s.id)?.lastLine">{{ stateOf(s.id)?.status === 'running' ? (stateOf(s.id)?.lastLine || $t('rodando')) : stateOf(s.id)?.status === 'exited' ? $t('encerrado') : $t('parado') }}</small>
        <button v-if="stateOf(s.id)?.status === 'running'" type="button" class="ghost icon small" :title="$t('Parar')" :disabled="bulkBusy || !!busy" @click="stop(s)"><Icon name="stop" :size="12" /></button>
        <button v-else type="button" class="ghost icon small play" :title="$t('Iniciar')" :disabled="bulkBusy || !!busy" @click="start(s)"><Icon name="play" :size="12" /></button>
        <button type="button" class="ghost icon small" :title="$t('Ver o terminal (aba no painel)')" @click="(open = false), openTerminalTab({ kind: 'service', serviceId: s.id })"><Icon name="terminal" :size="12" /></button>
      </div>
      </div>
      <button type="button" class="ghost item" @click="manage"><Icon name="settings" :size="13" /> {{ $t('Gerenciar serviços…') }}</button>
    </div>
  </div>
</template>

<style scoped>
.services { position: relative; flex: none; }
.nodrag, button { -webkit-app-region: no-drag; }
.icon { position: relative; }
.icon.on { color: var(--accent); background: var(--accent-soft); }
.icon.live { color: var(--add); }
.icon.warning { color: var(--del); }
.count {
  position: absolute; top: 3px; right: 3px; min-width: 14px; height: 14px; padding: 0 4px; border-radius: 999px;
  display: inline-grid; place-items: center; font-size: 9.5px; font-weight: 700; font-family: var(--mono);
  background: var(--add); color: var(--bg); box-shadow: 0 0 0 2px var(--panel);
}
.alert-count { background: var(--del); }
.menu {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 40; width: 320px; padding: 6px;
  background: var(--panel); border: 1px solid var(--border); border-radius: 12px; box-shadow: 0 16px 48px rgba(0, 0, 0, 0.35);
  display: flex; flex-direction: column; gap: 2px; animation: drop 0.12s ease-out;
}
@keyframes drop { from { opacity: 0; transform: translateY(-4px); } }
.head { display: flex; align-items: center; justify-content: space-between; padding: 4px 10px 6px; border-bottom: 1px solid var(--border); margin-bottom: 2px; }
.head strong { font-size: 13px; }
.head small { font-size: 11.5px; }
.head-right { display: inline-flex; align-items: center; gap: 4px; }
.head .bulk-action { width: 26px; height: 26px; padding: 0; border-radius: 6px; color: var(--muted); }
.start-all:hover:not(:disabled) { color: var(--add); background: color-mix(in srgb, var(--add) 12%, transparent); }
.restart-all:hover:not(:disabled) { color: var(--accent); background: var(--accent-soft); }
.stop-all:hover:not(:disabled) { color: var(--del); background: color-mix(in srgb, var(--del) 12%, transparent); }
.sec { margin: 6px 10px 2px; font-size: 10.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: var(--faint); }
.alert-heading { color: var(--del); }
.external-row { background: color-mix(in srgb, var(--del) 8%, transparent); }
.end-external { height: 22px; padding: 0 6px; color: var(--del); font-size: 11px; }
.extra-external { margin: 0 10px 4px; font-size: 11px; }
.search { display: flex; align-items: center; gap: 8px; height: 30px; padding: 0 10px; margin: 0 0 2px; border-bottom: 1px solid var(--border); }
.search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; padding: 0; font-size: 12px; color: var(--text); }
.search input:focus { box-shadow: none; }
.rows { max-height: min(60vh, 520px); overflow: auto; display: flex; flex-direction: column; }
.none { margin: 6px 10px 8px; font-size: 12.5px; }
/* linha compacta: ponto, nome, e à direita o estado ou as portas e as ações */
.row { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 4px 0 10px; border-radius: 7px; min-width: 0; }
.row:hover { background: var(--hover); }
.dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: var(--faint); opacity: 0.5; }
.dot.running { background: var(--add); opacity: 1; }
.dot.exited { background: var(--mod); opacity: 1; }
.name { font-size: 12.5px; font-weight: 600; flex: 0 1 auto; min-width: 40px; }
.side { margin-left: auto; min-width: 0; flex: 0 1 auto; font-size: 11.5px; text-align: right; }
.ports { display: inline-flex; align-items: center; gap: 8px; flex: none; }
/* porta como link: abre http://localhost:porta */
.port { font-family: var(--mono); font-size: 11.5px; font-weight: 600; color: var(--hunk); text-decoration: none; cursor: pointer; }
.port:hover { text-decoration: underline; }
.small { width: 22px; height: 22px; color: var(--muted); flex: none; }
.small:hover { color: var(--text); }
.small.play { color: var(--add); }
.item { justify-content: flex-start; gap: 8px; height: 28px; padding: 0 10px; font-size: 12px; font-weight: 500; color: var(--muted); border-top: 1px solid var(--border); border-radius: 0 0 8px 8px; margin-top: 4px; }
.item:hover { color: var(--text); }
</style>
