import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'

export type VoiceCallState = 'listening' | 'thinking' | 'responding' | 'muted' | 'typing'

interface ConversationMicrophone {
  phase: Ref<'idle' | 'recording' | 'transcribing'>
  error: Ref<string | null>
  start(): Promise<void>
  cancel(): void
  flush(): void
  hangUp(): void
}

/** Uma ligação por vez, inclusive entre o gerenciador e as janelas dos agentes. */
export function useVoiceCallOwnership(active: Ref<boolean>, end: () => void) {
  const channel = new BroadcastChannel('ovseer-voice-call')
  channel.onmessage = () => { if (active.value) end() }
  watch(active, (on) => { if (on) channel.postMessage('start') }, { flush: 'sync' })
  onScopeDispose(() => channel.close())
}

/** Alterna a escuta e a resposta do agente sem gravar a própria voz sintetizada. */
export function useVoiceConversation(options: {
  active: Ref<boolean>
  busy: () => boolean
  speaking: () => boolean
  voicePhase: () => 'idle' | 'generating' | 'playing'
  microphone: ConversationMicrophone
  end: () => void
}) {
  const muted = ref(false)
  const typing = ref(false)
  const mic = options.microphone
  let resumeTimer: ReturnType<typeof setTimeout> | undefined
  const canListen = () => options.active.value && !muted.value && !typing.value && !options.busy() && !options.speaking() && mic.phase.value === 'idle'
  function resume() {
    clearTimeout(resumeTimer)
    if (!canListen()) return
    resumeTimer = setTimeout(() => {
      if (!canListen()) return
      void mic.start().then(() => {
        if (canListen() && !mic.error.value) resume()
      })
    }, 350)
  }
  watch(options.active, () => {
    muted.value = false
    typing.value = false
    // Ao iniciar, fecha também um ditado comum: o modo conversa precisa do detector de pausas.
    mic.hangUp()
  }, { flush: 'sync' })
  watch([options.active, muted, typing, options.busy, options.speaking, mic.phase], () => {
    clearTimeout(resumeTimer)
    if (!options.active.value) return
    if (options.busy() || options.speaking()) mic.flush()
    else resume()
  }, { immediate: true })
  watch(mic.error, (error) => { if (error && options.active.value) options.end() })
  const state = computed<VoiceCallState>(() => {
    if (typing.value) return 'typing'
    if (options.voicePhase() === 'playing') return 'responding'
    if (options.busy() || options.speaking() || mic.phase.value === 'transcribing') return 'thinking'
    if (muted.value) return 'muted'
    return 'listening'
  })
  function toggleMute() {
    muted.value = !muted.value
    if (muted.value) mic.cancel()
  }
  function toggleTyping() {
    typing.value = !typing.value
    if (typing.value) mic.cancel()
  }
  onScopeDispose(() => {
    clearTimeout(resumeTimer)
    if (options.active.value) options.end()
    mic.hangUp()
  })
  return { muted, typing, state, toggleMute, toggleTyping }
}
