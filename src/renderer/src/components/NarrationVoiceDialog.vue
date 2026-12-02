<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { NARRATION_LANGUAGE_NAMES, type NarrationLanguage, type NarrationVoice } from '@shared/recording'
import { api } from '../store'
import Modal from './Modal.vue'

/**
 * Um agente pediu para narrar uma gravação num idioma cuja voz ainda não está neste computador. Nada é baixado
 * sem o usuário aceitar aqui: o download do modelo de voz (do Hugging Face) ou, para a voz que é do macOS, o
 * caminho para adicioná-la nos Ajustes do Sistema.
 */
const props = defineProps<{ language: NarrationLanguage }>()
const emit = defineEmits<{ close: [] }>()
const voice = ref<NarrationVoice | null>(null)
const token = ref('')
const progress = ref('')
const error = ref('')
const busy = ref(false)
const name = NARRATION_LANGUAGE_NAMES[props.language]
const clean = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

async function refresh() {
  try { voice.value = (await api.recordingVoices()).find((v) => v.language === props.language) ?? null }
  catch (e) { error.value = clean(e) }
}
async function install() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  progress.value = 'Verificando a instalação…'
  try { voice.value = await api.recordingInstallVoice(props.language, token.value || undefined) }
  catch (e) { error.value = clean(e); await refresh() }
  finally { token.value = ''; busy.value = false; progress.value = '' }
}
let off: (() => void) | undefined
onMounted(() => {
  void refresh()
  off = api.onVoiceProgress((message) => { if (busy.value) progress.value = message })
})
onUnmounted(() => off?.())
</script>

<template>
  <Modal :title="$t('Voz para narrar em {value1}', { value1: (name) })" :width="480" show-close @close="busy || emit('close')">
    <p>{{ $t('Um agente pediu para narrar uma gravação de tela em') }} {{ name }}{{ $t(', e a voz desse idioma ainda não está neste computador.') }}</p>
    <p v-if="voice?.ready" class="ready" role="status">{{ $t('✓ Voz em') }} {{ name }} {{ $t('pronta') }}{{ voice.voice ? ` (${voice.voice})` : '' }}{{ $t('. Peça ao agente para continuar.') }}</p>
    <template v-else-if="voice?.missing === 'download'">
      <p v-if="language === 'zh'">{{ $t('O Ovseer pode baixar o modelo de voz agora (cerca de') }} {{ voice.sizeMb }} {{ $t('MB, do Hugging Face; ocupa uns 1,9 GB em disco e leva alguns minutos). A narração em') }} {{ name }} {{ $t('usa a mesma voz do português, clonada; se a voz em português ainda não estiver aqui, ela é baixada junto. Depois disso a fala é gerada neste computador, sem enviar o texto para um serviço de voz.') }}</p>
      <p v-else>{{ $t('O Ovseer pode baixar o modelo de voz agora (cerca de') }} {{ voice.sizeMb }} {{ $t('MB, do Hugging Face) e instalar o sintetizador Phonon, se ele ainda não estiver aqui. Depois disso a fala é gerada neste computador, sem enviar o texto para um serviço de voz.') }}</p>
      <template v-if="voice.needsToken">
        <label for="narration-token">{{ $t('Token do Hugging Face') }}</label>
        <input id="narration-token" v-model="token" type="password" autocomplete="off" placeholder="HF_TOKEN" :disabled="busy" />
        <small class="faint">{{ language === 'zh' ? $t('A voz em português, que serve de referência,') : $t('Este modelo') }} {{ $t('só baixa para quem aceitou os termos na') }} <a href="#" @click.prevent="api.openExternal(language === 'zh' ? 'https://huggingface.co/gradium/phonon-40m-pt' : voice.modelUrl ?? '')">{{ $t('página do modelo') }}</a>{{ $t('. Se HF_TOKEN já estiver no ambiente, deixe vazio. O token digitado é usado só no download e não é salvo pelo Ovseer.') }}</small>
      </template>
      <small class="faint">{{ language === 'zh' ? $t('Modelo: {value1}.', { value1: (voice.license) }) : $t('Licença do modelo: {value1}. Voz {value2}, do catálogo Apache 2.0.', { value1: (voice.license), value2: (voice.voice) }) }}</small>
    </template>
    <template v-else-if="voice?.missing === 'system'">
      <p>{{ $t('A narração em') }} {{ name }} {{ $t('usa uma voz do próprio macOS, que o Ovseer não consegue baixar. Para adicioná-la:') }}</p>
      <ol>
        <li>{{ $t('Abra') }} <strong>{{ $t('Ajustes do Sistema') }}</strong> {{ $t('e vá em') }} <strong>{{ $t('Acessibilidade → Conteúdo Falado') }}</strong>.</li>
        <li>{{ $t('Em') }} <strong>{{ $t('Voz do Sistema') }}</strong>{{ $t(', escolha') }} <strong>{{ $t('Gerenciar Vozes…') }}</strong></li>
        <li>{{ $t('Em') }} <strong>{{ $t('Chinês (China continental)') }}</strong>{{ $t(', baixe uma voz (por exemplo, Tingting).') }}</li>
      </ol>
    </template>
    <p v-if="progress" class="progress" role="status">{{ progress }}</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template #footer>
      <button type="button" :disabled="busy" @click="emit('close')">{{ voice?.ready ? $t('Fechar') : $t('Agora não') }}</button>
      <button v-if="voice?.missing === 'download'" type="button" class="primary" :disabled="busy" @click="install">{{ busy ? $t('Baixando…') : $t('Baixar e instalar') }}</button>
      <button v-else-if="voice?.missing === 'system'" type="button" class="primary" :disabled="busy" @click="refresh">{{ $t('Já adicionei, verificar') }}</button>
    </template>
  </Modal>
</template>

<style scoped>
p { margin: 0; line-height: 1.55; font-size: 12.5px; }
ol { margin: 0; padding-left: 20px; display: grid; gap: 6px; font-size: 12.5px; line-height: 1.5; }
label { font-size: 12px; font-weight: 600; margin-bottom: -6px; }
input { box-sizing: border-box; width: 100%; height: 30px; }
small { font-size: 11.5px; line-height: 1.45; }
small a { color: var(--accent); }
.ready { color: var(--add); font-weight: 600; }
.progress { color: var(--muted); }
.error { color: var(--del); }
</style>
