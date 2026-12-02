<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { VoiceCallState } from '../voiceConversation'
import Icon from './Icon.vue'

defineProps<{ state: VoiceCallState; muted: boolean; typing: boolean; canDictate: boolean }>()
const emit = defineEmits<{ toggleMute: []; end: []; stopReply: []; toggleTyping: [] }>()
const elapsed = ref(0)
const startedAt = Date.now()
const elapsedLabel = computed(() => `${Math.floor(elapsed.value / 60)}:${String(elapsed.value % 60).padStart(2, '0')}`)
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => { timer = setInterval(() => (elapsed.value = Math.floor((Date.now() - startedAt) / 1000)), 1000) })
onUnmounted(() => clearInterval(timer))
</script>

<template>
  <div class="voice-stage" :class="state">
    <span class="voice-grip" aria-hidden="true" />
    <small class="voice-session"><i class="voice-led" /> {{ $t('CONVERSA POR VOZ ·') }} {{ elapsedLabel }}</small>
    <div v-if="!typing" class="voice-focus" :class="state" aria-hidden="true">
      <span class="voice-ring outer" /><span class="voice-ring inner" />
      <span class="voice-core">
        <span v-if="state === 'responding'" class="voice-bars"><i v-for="n in 7" :key="n" /></span>
        <Icon v-else-if="muted || !canDictate" name="micOff" :size="29" />
        <Icon v-else-if="state === 'listening'" name="mic" :size="29" />
        <span v-else class="voice-dots"><i v-for="n in 3" :key="n" /></span>
      </span>
    </div>
    <div class="voice-description" aria-live="polite">
      <strong>{{ state === 'responding' ? $t('Respondendo') : state === 'thinking' ? $t('Pensando') : state === 'muted' ? $t('Microfone mudo') : state === 'typing' ? $t('Digite sua mensagem') : canDictate ? $t('Ouvindo') : $t('Microfone indisponível') }}</strong>
      <span>{{ state === 'responding' ? $t('Use Parar para interromper') : state === 'thinking' ? $t('Só um instante…') : state === 'muted' ? $t('Toque em Ativar para voltar a falar') : state === 'typing' ? $t('Envie o texto abaixo') : canDictate ? $t('Pode falar') : $t('Use Digitar para conversar') }}</span>
    </div>
    <div class="voice-controls">
      <button type="button" class="voice-action" :disabled="!canDictate" :title="muted ? $t('Ativar microfone') : $t('Deixar microfone mudo')" @click="emit('toggleMute')"><span class="voice-action-icon"><Icon :name="muted ? 'mic' : 'micOff'" :size="18" /></span><small>{{ muted ? $t('Ativar') : $t('Mudo') }}</small></button>
      <button type="button" class="voice-action end" :title="$t('Encerrar conversa por voz')" @click="emit('end')"><span class="voice-action-icon"><Icon name="x" :size="23" /></span><small>{{ $t('Encerrar') }}</small></button>
      <button v-if="state === 'responding'" type="button" class="voice-action" :title="$t('Parar resposta em voz')" @click="emit('stopReply')"><span class="voice-action-icon"><Icon name="stop" :size="18" /></span><small>{{ $t('Parar') }}</small></button>
      <button v-else type="button" class="voice-action" :title="typing ? $t('Voltar à conversa por voz') : $t('Escrever uma mensagem')" @click="emit('toggleTyping')"><span class="voice-action-icon"><Icon :name="typing ? 'mic' : 'keyboard'" :size="18" /></span><small>{{ typing ? $t('Voltar') : $t('Digitar') }}</small></button>
    </div>
  </div>
</template>

<style scoped>
.voice-stage { box-sizing: border-box; display: flex; flex-direction: column; align-items: center; width: 100%; height: clamp(310px, 43vh, 410px); padding: 12px 12px 16px; border-radius: 22px 22px 0 0; background: color-mix(in srgb, var(--panel-2) 80%, var(--bg)); text-align: center; }
.voice-stage.typing { height: auto; min-height: 170px; }
.voice-grip { display: block; width: 35px; height: 4px; border-radius: 4px; background: var(--border); flex: none; }
.voice-session { display: flex; align-items: center; justify-content: center; gap: 7px; min-height: 16px; margin-top: 13px; color: var(--accent); font-size: 10px; font-weight: 700; letter-spacing: .1em; }
.voice-led { width: 6px; height: 6px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 8px var(--accent); }
.voice-focus { position: relative; display: grid; place-items: center; width: 116px; height: 116px; flex: none; margin: auto 0 10px; }
.voice-ring { position: absolute; border: 1px solid color-mix(in srgb, var(--accent) 24%, var(--border)); border-radius: 50%; }
.voice-ring.outer { inset: 0; }
.voice-ring.inner { inset: 15px; border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); }
.voice-core { display: grid; place-items: center; width: 64px; height: 64px; border-radius: 50%; color: var(--accent); background: color-mix(in srgb, var(--accent) 17%, var(--panel)); }
.voice-focus.listening .voice-core { background: var(--accent); color: var(--on-accent); box-shadow: 0 0 0 12px color-mix(in srgb, var(--accent) 13%, transparent); }
.voice-focus.listening .voice-ring.inner { animation: voice-pulse 1.8s ease-in-out infinite; }
.voice-focus.thinking .voice-ring.outer { border-style: dashed; animation: voice-turn 9s linear infinite; }
.voice-focus.responding .voice-core { border: 1px solid color-mix(in srgb, var(--accent) 60%, var(--border)); }
.voice-focus.muted { opacity: .55; }
.voice-dots, .voice-bars { display: flex; align-items: center; justify-content: center; gap: 4px; height: 26px; }
.voice-dots i { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); animation: voice-dot 1.2s ease-in-out infinite; }
.voice-dots i:nth-child(2) { animation-delay: .18s; }
.voice-dots i:nth-child(3) { animation-delay: .36s; }
.voice-bars i { width: 3px; height: 10px; border-radius: 3px; background: var(--accent); animation: voice-wave .7s ease-in-out infinite alternate; }
.voice-bars i:nth-child(2), .voice-bars i:nth-child(6) { animation-delay: .1s; }
.voice-bars i:nth-child(3), .voice-bars i:nth-child(5) { animation-delay: .25s; }
.voice-bars i:nth-child(4) { animation-delay: .4s; }
.voice-description { display: flex; flex-direction: column; gap: 3px; min-height: 44px; }
.voice-description strong { color: var(--text); font-size: 16px; }
.voice-description span { color: var(--muted); font-size: 11px; }
.voice-controls { display: flex; align-items: flex-start; justify-content: center; gap: 14px; width: 100%; margin-top: auto; padding-top: 12px; }
.voice-action { display: flex; flex-direction: column; align-items: center; gap: 5px; width: 68px; height: 68px; flex: none; padding: 0; border: 0; background: transparent; color: var(--muted); cursor: pointer; }
.voice-action:hover:not(:disabled) { color: var(--text); }
.voice-action:disabled { opacity: .45; cursor: default; }
.voice-action-icon { display: grid; place-items: center; width: 43px; height: 43px; flex: none; border-radius: 50%; background: var(--panel); }
.voice-action.end .voice-action-icon { background: color-mix(in srgb, var(--del) 25%, var(--panel)); color: color-mix(in srgb, var(--del) 60%, var(--text)); }
.voice-action small { font-size: 10px; }
@keyframes voice-pulse { 50% { transform: scale(1.12); opacity: .5; } }
@keyframes voice-turn { to { transform: rotate(360deg); } }
@keyframes voice-dot { 50% { opacity: .3; transform: translateY(-3px); } }
@keyframes voice-wave { to { height: 24px; } }
@media (prefers-reduced-motion: reduce) { .voice-ring, .voice-dots i, .voice-bars i { animation: none !important; } }
</style>
