<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import type { ChromeExtensionSetup } from '@shared/types'
import { api } from '../store'
import Modal from './Modal.vue'

const emit = defineEmits<{ close: [] }>()
const setup = ref<ChromeExtensionSetup | null>(null)
const error = ref('')
const busy = ref(false)
const copied = ref('')
let timer: ReturnType<typeof setInterval> | undefined
const clean = (e: unknown) => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

async function refresh() {
  try { setup.value = await api.chromeExtensionSetup() }
  catch (e) { error.value = clean(e) }
}
async function action(kind: 'folder' | 'path') {
  busy.value = true; error.value = ''; copied.value = ''
  try {
    if (kind === 'folder') await api.chromeExtensionPrepare()
    else { await api.chromeExtensionCopyFolder(); copied.value = 'Caminho copiado. Cole na janela de seleção do Chrome seguindo o passo 2.' }
  } catch (e) { error.value = clean(e) }
  finally { busy.value = false }
}
async function close() {
  if (busy.value) return
  try { if (setup.value) await api.chromeExtensionAcknowledge(setup.value.revision); emit('close') }
  catch (e) { error.value = clean(e) }
}
onMounted(() => { void refresh(); timer = setInterval(() => { void refresh() }, 2000) })
onUnmounted(() => clearInterval(timer))
</script>

<template>
  <Modal :title="$t('Extensão do Chrome incluída no Ovseer')" :width="620" @close="close">
    <p>{{ $t('A extensão já vem com esta versão do aplicativo. Não precisa baixar nada separado; falta carregá-la uma vez no Chrome.') }}</p>
    <p v-if="setup?.outdated" class="update-hint outdated" role="alert"><strong>{{ $t('A extensão no Chrome está desatualizada.') }}</strong> {{ $t('O Chrome está com') }} {{ setup.loadedVersion ? $t('a versão {value1}', { value1: (setup.loadedVersion) }) : $t('uma versão anterior') }} {{ $t('e este Ovseer traz a') }} {{ setup.version }}{{ $t('. Os arquivos já foram atualizados: em') }} <code>chrome://extensions</code>{{ $t(', encontre') }} <strong>Ovseer</strong> {{ $t('e clique em') }} <strong>{{ $t('Recarregar') }}</strong> {{ $t('(seta circular). Este aviso some sozinho quando a versão nova conectar.') }}</p>
    <p v-else class="update-hint"><strong>{{ $t('Já instalou?') }}</strong> {{ $t('Os arquivos da pasta abaixo foram atualizados pelo Ovseer. Em') }} <code>chrome://extensions</code>{{ $t(', encontre') }} <strong>Ovseer</strong> {{ $t('e clique em') }} <strong>{{ $t('Recarregar') }}</strong> {{ $t('(seta circular).') }}</p>
    <ol>
      <li>
        <strong>{{ $t('Copie o caminho da extensão.') }}</strong>
        <p>{{ $t('Clique em') }} <strong>{{ $t('Copiar caminho') }}</strong> {{ $t('para usar esta pasta na instalação do Chrome.') }}</p>
        <input v-if="setup" :value="setup.folder" readonly :aria-label="$t('Pasta da extensão')" @focus="($event.target as HTMLInputElement).select()" />
        <div class="actions"><button :disabled="busy || !setup" @click="action('path')">{{ $t('Copiar caminho') }}</button><button class="ghost" :disabled="busy || !setup" @click="action('folder')">{{ $t('Abrir pasta') }}</button></div>
        <p v-if="copied" class="copied" role="status">{{ copied }}</p>
      </li>
      <li>
        <strong>{{ $t('Carregue no Chrome.') }}</strong>
        <p>{{ $t('Digite') }} <code>chrome://extensions</code> {{ $t('na barra de endereço, ative') }} <strong>{{ $t('Modo do desenvolvedor') }}</strong> {{ $t('e clique em') }} <strong>{{ $t('Carregar sem compactação') }}</strong>.</p>
        <div class="folder-help">
          <strong>{{ $t('Na janela de seleção da pasta:') }}</strong>
          <p><strong>{{ $t('macOS:') }}</strong> {{ $t('pressione') }} <kbd>⌘ ⇧ G</kbd> {{ $t('(Command + Shift + G) para abrir') }} <strong>{{ $t('Ir para a pasta') }}</strong>{{ $t('. Cole o caminho com') }} <kbd>⌘ V</kbd>{{ $t(', pressione') }} <strong>Enter</strong> {{ $t('e clique em') }} <strong>{{ $t('Selecionar') }}</strong>.</p>
          <p><strong>{{ $t('Windows:') }}</strong> {{ $t('cole o caminho na barra de endereço da janela, pressione') }} <strong>Enter</strong> {{ $t('e confirme a seleção da pasta.') }}</p>
          <p>{{ $t('Selecione a pasta') }} <strong>{{ $t('chrome-extension') }}</strong> {{ $t('que contém o arquivo') }} <code>manifest.json</code>.</p>
        </div>
      </li>
      <li>
        <strong>{{ $t('A conexão é automática.') }}</strong>
        <p>{{ $t('Mantenha o Ovseer aberto neste computador. A extensão encontra o aplicativo sozinha, sem código nem configuração. No menu de extensões (peça de quebra-cabeça), fixe') }} <strong>Ovseer</strong> {{ $t('para acompanhar as conversas.') }}</p>
        <p class="connection" :class="{ connected: setup?.connected }" role="status">{{ setup?.connected ? $t('✓ Extensão conectada ao Ovseer{value1}.', { value1: (setup.loadedVersion ? ` (versão ${setup.loadedVersion})` : '') }) : $t('Aguardando conexão da extensão.') }}</p>
      </li>
      <li>
        <strong>{{ $t('O agente abre a própria aba.') }}</strong>
        <p>{{ $t('Quando você pedir uma tarefa no navegador, o agente abre e controla a aba diretamente. A faixa na página mostra qual conversa está trabalhando. Use') }} <strong>{{ $t('Interromper') }}</strong>{{ $t(', na faixa ou no popup, para parar; depois, clique em') }} <strong>{{ $t('Retomar') }}</strong> {{ $t('quando quiser continuar.') }}</p>
      </li>
    </ol>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p class="later">{{ $t('Abra este guia quando precisar em') }} <strong>{{ $t('Configurações → Agentes → Extensão do Chrome') }}</strong>.</p>
    <template #footer><button class="ghost" :disabled="busy" @click="close">{{ $t('Fechar guia') }}</button></template>
  </Modal>
</template>

<style scoped>
p { margin: 0; line-height: 1.55; }
.update-hint { padding: 10px 12px; background: var(--hover); border: 1px solid var(--border); border-radius: 8px; }
.update-hint.outdated { background: color-mix(in srgb, var(--mod) 12%, transparent); border-color: color-mix(in srgb, var(--mod) 45%, var(--border)); }
ol { margin: 0; padding-left: 22px; display: grid; gap: 16px; }
li { padding-left: 3px; }
li p { margin: 5px 0 8px; color: var(--muted); }
input { box-sizing: border-box; width: 100%; padding: 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--text); font: 11px monospace; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
button { padding: 7px 10px; border-radius: 6px; }
code { font-size: 12px; user-select: text; color: var(--text); }
.folder-help { padding: 10px 12px; margin-top: 8px; border: 1px solid var(--border); border-radius: 8px; background: var(--hover); }
.folder-help p:last-child { margin-bottom: 0; }
kbd { padding: 2px 5px; border: 1px solid var(--border); border-radius: 4px; font: 12px monospace; white-space: nowrap; color: var(--text); }
.connection, .later { font-size: 11px; color: var(--muted); }
.connected, .copied { color: var(--accent); }
.error { color: var(--del); }
</style>
