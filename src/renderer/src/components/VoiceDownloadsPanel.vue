<script setup lang="ts">
import { t as translate } from '../i18n'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { NARRATION_LANGUAGES, type NarrationLanguage, type NarrationVoice } from '@shared/recording'
import { api } from '../store'
import Icon from './Icon.vue'

/**
 * Vozes locais (conversa por voz e narração das gravações), nas Configurações: o que já está neste computador e um
 * único botão que baixa tudo o que falta, idioma por idioma. Nada é baixado sem esse clique.
 */
const voices = ref<NarrationVoice[]>([])
const loading = ref(true)
const token = ref('')
const busy = ref<NarrationLanguage | null>(null)
const progress = ref('')
const error = ref('')
const done = ref<string[]>([])
const clean = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** As que o Ovseer consegue baixar (a voz do macOS é adicionada nos Ajustes do Sistema) */
const downloadable = computed(() => voices.value.filter((v) => v.missing === 'download'))
const systemMissing = computed(() => voices.value.filter((v) => v.missing === 'system'))
const needsToken = computed(() => downloadable.value.some((v) => v.needsToken))
const totalMb = computed(() => downloadable.value.reduce((sum, v) => sum + (v.sizeMb ?? 0), 0))

async function refresh() {
  try { voices.value = await api.recordingVoices() } catch (e) { error.value = clean(e) }
  finally { loading.value = false }
}
async function downloadAll() {
  if (busy.value) return
  error.value = ''
  done.value = []
  // na ordem dos idiomas: o chinês vem por último porque depende do português (a referência da voz clonada)
  for (const language of NARRATION_LANGUAGES) {
    const voice = voices.value.find((v) => v.language === language)
    if (!voice || voice.missing !== 'download') continue
    busy.value = language
    progress.value = `Baixando a voz em ${voice.name}…`
    try {
      await api.recordingInstallVoice(language, token.value || undefined)
      done.value.push(voice.name)
    } catch (e) {
      error.value = translate('Voz em {value1}: {value2}', { value1: voice.name, value2: clean(e) })
      break
    } finally {
      await refresh()
    }
  }
  busy.value = null
  progress.value = ''
  token.value = ''
}
let off: (() => void) | undefined
onMounted(() => {
  void refresh()
  off = api.onVoiceProgress((message) => { if (busy.value) progress.value = message })
})
onUnmounted(() => off?.())
</script>

<template>
  <div class="field">
    <strong>{{ $t('Vozes locais') }}</strong>
    <p>{{ $t('A conversa por voz e a narração das gravações de tela usam vozes geradas neste computador, sem enviar texto para um serviço. Cada idioma é um download único.') }}</p>
    <ul v-if="voices.length" class="voices">
      <li v-for="v in voices" :key="v.language" :class="{ ready: v.ready }">
        <Icon :name="v.ready ? 'check' : busy === v.language ? 'hourglass' : 'down'" :size="13" />
        <span class="lang">{{ v.name }}</span>
        <small class="faint">{{ v.ready ? (v.voice ? $t('pronta · {value1}', { value1: (v.voice) }) : $t('pronta')) : v.missing === 'system' ? $t('voz do macOS: adicione nos Ajustes do Sistema') : `${v.sizeMb} MB${v.needsToken ? ' · exige token' : ''}` }}</small>
      </li>
    </ul>
    <p v-else-if="loading" class="faint">{{ $t('Verificando…') }}</p>
    <template v-if="downloadable.length">
      <template v-if="needsToken">
        <label for="voices-token">{{ $t('Token do Hugging Face') }}</label>
        <input id="voices-token" v-model="token" type="password" autocomplete="off" placeholder="HF_TOKEN" :disabled="!!busy" />
        <p class="faint">{{ $t('Alguma das vozes exige conta do Hugging Face com os termos do modelo aceitos. O token é usado só no download e não é salvo. Com a conta do Ovseer conectada e o servidor configurado, este campo some.') }}</p>
      </template>
      <div class="row">
        <button type="button" class="primary" :disabled="!!busy" @click="downloadAll">{{ busy ? $t('Baixando…') : $t('Baixar tudo ({value1}, cerca de {value2} MB)', { value1: (downloadable.length === 1 ? '1 voz' : `${downloadable.length} vozes`), value2: (totalMb) }) }}</button>
      </div>
      <p class="faint">{{ $t('Instala o sintetizador, se faltar, e cada modelo de voz, um por vez. A voz em chinês ocupa uns 1,9 GB em disco depois de preparada e leva alguns minutos.') }}</p>
    </template>
    <p v-else-if="!loading && !error" class="ok">{{ $t('✓ Todas as vozes que o Ovseer baixa já estão neste computador.') }}</p>
    <p v-if="systemMissing.length" class="faint">{{ systemMissing.map((v) => v.name).join(', ') }}{{ $t(': voz do próprio macOS, em Ajustes do Sistema → Acessibilidade → Conteúdo Falado → Gerenciar Vozes.') }}</p>
    <p v-if="progress" class="progress" role="status">{{ progress }}</p>
    <p v-if="done.length && !busy" class="ok" role="status">{{ $t('✓ Baixadas:') }} {{ done.join(', ') }}.</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.field { display: flex; flex-direction: column; gap: 6px; max-width: 560px; }
.field > strong { font-size: 13.5px; }
.field > p { margin: 0; font-size: 12.5px; color: var(--muted); line-height: 1.45; }
.voices { list-style: none; margin: 4px 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.voices li { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--muted); }
.voices li.ready { color: var(--text); }
.voices li.ready svg { color: var(--add); }
.lang { font-weight: 600; min-width: 80px; text-transform: capitalize; }
label { font-size: 12px; color: var(--muted); margin-top: 4px; }
input { box-sizing: border-box; width: 100%; height: 30px; }
.row { display: flex; gap: 8px; margin-top: 2px; }
.ok { color: var(--add); font-size: 12.5px; margin: 0; }
.progress { font-size: 12.5px; color: var(--muted); margin: 0; }
.error { font-size: 12.5px; color: var(--del); margin: 0; }
</style>
