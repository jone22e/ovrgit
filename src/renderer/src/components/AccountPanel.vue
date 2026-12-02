<script setup lang="ts">
import { t as translate } from '../i18n'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import type { AuthStatus, CliUpdateProvider } from '@shared/types'
import { api, openTerminalTab, toast } from '../store'
import Icon from './Icon.vue'
import AgentLogo from './AgentLogo.vue'

const props = defineProps<{ provider: CliUpdateProvider }>()

const LABEL: Record<CliUpdateProvider, { name: string; account: string; install: string; installHint: string }> = {
  claude: {
    name: 'Claude Code',
    account: 'conta Claude',
    install: 'https://claude.com/claude-code',
    installHint: 'Instale o Claude Code (claude.com/claude-code) e reabra esta tela.'
  },
  codex: {
    name: 'Codex CLI',
    account: 'conta ChatGPT',
    install: 'https://github.com/openai/codex',
    installHint: 'Instale com "npm i -g @openai/codex" e reabra esta tela.'
  },
  agy: {
    name: 'Antigravity CLI',
    account: 'conta Google',
    install: 'https://antigravity.google',
    installHint: 'Instale o Antigravity (antigravity.google) e rode "agy" uma vez no terminal.'
  }
}
/** O Antigravity só entra pelo próprio comando: abrimos o terminal já com "agy" digitado */
const isAgy = props.provider === 'agy'

const status = ref<AuthStatus | null>(null)
const loggingIn = ref(false)
const url = ref<string | null>(null)
const code = ref('')
const error = ref<string | null>(null)
const busy = ref(false)

async function load() {
  status.value = null
  error.value = null
  status.value = await api.authStatus(props.provider)
}

async function login() {
  error.value = null
  if (props.provider === 'agy') {
    openTerminalTab({ kind: 'local', command: 'agy' })
    toast(translate('Terminal aberto com o Antigravity: conclua o login lá e volte aqui em "Verificar de novo".'))
    return
  }
  url.value = null
  code.value = ''
  loggingIn.value = true
  await api.authLogin(props.provider)
}

async function sendCode() {
  if (!code.value.trim()) return
  await api.authSendCode(code.value)
  code.value = ''
}

async function cancel() {
  loggingIn.value = false
  await api.authCancel()
}

async function logout() {
  if (props.provider === 'agy') return
  busy.value = true
  try {
    status.value = await api.authLogout(props.provider)
  } finally {
    busy.value = false
  }
}

const off = api.onAuthEvent((e) => {
  if (!loggingIn.value) return
  if (e.type === 'url') url.value = e.url
  else if (e.type === 'done') {
    loggingIn.value = false
    if (e.status) status.value = e.status
    if (!e.ok) error.value = e.error ?? translate('Não foi possível entrar.')
  }
})

onMounted(load)
onUnmounted(() => {
  off()
  if (loggingIn.value) api.authCancel()
})
watch(
  () => props.provider,
  () => {
    if (loggingIn.value) cancel()
    load()
  }
)
</script>

<template>
  <div class="account">
    <div v-if="!status" class="row faint"><AgentLogo :source="provider" :size="15" /> <span class="spinner" /> {{ $t('Verificando') }} {{ LABEL[provider].name }}…</div>

    <template v-else-if="!status.installed">
      <p class="bad">{{ LABEL[provider].name }} {{ $t('não encontrado.') }}</p>
      <p class="faint">{{ LABEL[provider].installHint }}</p>
      <div class="row">
        <button class="small" @click="api.openExternal(LABEL[provider].install)">
          <Icon name="external" :size="13" /> {{ $t('Como instalar') }}
        </button>
        <button class="small ghost" @click="load">{{ $t('Verificar de novo') }}</button>
      </div>
    </template>

    <template v-else-if="loggingIn">
      <p><span class="spinner inline" /> {{ $t('Conclua o login da sua') }} {{ LABEL[provider].account }} {{ $t('no navegador.') }}</p>
      <div class="row">
        <button v-if="url" class="small" @click="api.openExternal(url)">
          <Icon name="external" :size="13" /> {{ $t('Abrir navegador de novo') }}
        </button>
        <button class="small ghost" @click="cancel">{{ $t('Cancelar') }}</button>
      </div>
      <p class="faint">{{ $t('Se a página mostrar um código, cole aqui:') }}</p>
      <form class="row" @submit.prevent="sendCode">
        <input v-model="code" type="text" class="mono" :placeholder="$t('código de autorização')" spellcheck="false" />
        <button class="small primary" type="submit" :disabled="!code.trim()">{{ $t('Enviar') }}</button>
      </form>
    </template>

    <template v-else>
      <div class="row">
        <AgentLogo :source="provider" :size="15" />
        <span class="name">{{ LABEL[provider].name }}</span>
        <span class="dot" :class="status.loggedIn ? 'ok' : 'off'" />
        <span v-if="status.loggedIn">
          {{ $t('Conectado') }}<span v-if="status.detail" class="muted"> · {{ status.detail }}</span>
        </span>
        <span v-else class="muted">{{ $t('Não conectado') }}</span>
        <span class="spacer" />
        <button v-if="status.loggedIn && isAgy" class="small ghost" @click="load">{{ $t('Verificar de novo') }}</button>
        <button v-else-if="status.loggedIn" class="small ghost" :disabled="busy" @click="logout">{{ $t('Sair') }}</button>
        <button v-else class="small primary" @click="login">{{ $t('Entrar com a') }} {{ LABEL[provider].account }}</button>
      </div>
      <p v-if="!status.loggedIn && isAgy" class="faint">
        {{ $t('O login é feito pelo próprio') }} <span class="mono">{{ $t('agy') }}</span>{{ $t(': o botão abre o terminal com o comando; siga as instruções e depois clique em "Verificar de novo".') }}
      </p>
      <p v-else-if="!status.loggedIn" class="faint">
        {{ $t('O login usa sua assinatura, sem API key. O navegador vai abrir para você autorizar.') }}
      </p>
    </template>

    <p v-if="error" class="bad">{{ error }}</p>
  </div>
</template>

<style scoped>
.account {
  display: flex; flex-direction: column; gap: 8px;
  padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel-2);
}
.row { display: flex; align-items: center; gap: 8px; }
.spacer { flex: 1; }
p { margin: 0; font-size: 12px; }
.name { font-weight: 600; margin-right: 4px; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.dot.ok { background: var(--add); }
.dot.off { background: var(--faint); }
.bad { color: var(--del); }
.inline { display: inline-block; vertical-align: -2px; margin-right: 4px; width: 12px; height: 12px; }
input { height: 28px; font-size: 12px; }
</style>
