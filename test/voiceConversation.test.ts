import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useVoiceCallOwnership, useVoiceConversation } from '../src/renderer/src/voiceConversation'

const scopes: ReturnType<typeof effectScope>[] = []
beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  scopes.splice(0).forEach((scope) => scope.stop())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('troca de ligação entre agentes e gerenciador', () => {
  it('iniciar outra ligação encerra a anterior e libera os canais ao fechar', () => {
    const channels = new Set<Channel>()
    class Channel {
      onmessage: (() => void) | null = null
      constructor(_name: string) { channels.add(this) }
      postMessage() { for (const channel of channels) if (channel !== this) channel.onmessage?.() }
      close() { channels.delete(this) }
    }
    vi.stubGlobal('BroadcastChannel', Channel)
    const agent = ref(false)
    const manager = ref(false)
    const scope = effectScope()
    scopes.push(scope)
    scope.run(() => {
      useVoiceCallOwnership(agent, () => { agent.value = false })
      useVoiceCallOwnership(manager, () => { manager.value = false })
    })
    agent.value = true
    expect(agent.value).toBe(true)
    expect(manager.value).toBe(false)
    manager.value = true
    expect(agent.value).toBe(false)
    expect(manager.value).toBe(true)
    agent.value = true
    expect(agent.value).toBe(true)
    expect(manager.value).toBe(false)
    scope.stop()
    expect(channels.size).toBe(0)
  })
})

function setup() {
  const active = ref(false)
  const busy = ref(false)
  const speaking = ref(false)
  const voicePhase = ref<'idle' | 'generating' | 'playing'>('idle')
  const phase = ref<'idle' | 'recording' | 'transcribing'>('idle')
  const error = ref<string | null>(null)
  const microphone = {
    phase, error,
    start: vi.fn(async () => { phase.value = 'recording' }),
    cancel: vi.fn(() => { phase.value = 'idle' }),
    flush: vi.fn(() => { phase.value = 'idle' }),
    hangUp: vi.fn(() => { phase.value = 'idle' })
  }
  const end = vi.fn(() => { active.value = false })
  const scope = effectScope()
  scopes.push(scope)
  const call = scope.run(() => useVoiceConversation({ active, busy: () => busy.value, speaking: () => speaking.value, voicePhase: () => voicePhase.value, microphone, end }))!
  return { active, busy, speaking, voicePhase, microphone, end, scope, ...call }
}

describe('ligação com um agente', () => {
  it('preserva o ditado comum enquanto não há ligação', async () => {
    const call = setup()
    call.microphone.phase.value = 'recording'
    call.busy.value = true
    await nextTick()
    expect(call.microphone.flush).not.toHaveBeenCalled()
    expect(call.microphone.hangUp).not.toHaveBeenCalled()
    expect(call.microphone.phase.value).toBe('recording')
  })

  it('só abre o microfone quando o usuário inicia a ligação', async () => {
    const call = setup()
    await vi.advanceTimersByTimeAsync(1000)
    expect(call.microphone.start).not.toHaveBeenCalled()
    call.active.value = true
    await vi.advanceTimersByTimeAsync(350)
    expect(call.microphone.hangUp).toHaveBeenCalled()
    expect(call.microphone.start).toHaveBeenCalledOnce()
    expect(call.state.value).toBe('listening')
  })

  it('pausa enquanto o agente trabalha e fala, e volta a ouvir ao terminar o áudio', async () => {
    const call = setup()
    call.active.value = true
    await vi.advanceTimersByTimeAsync(350)
    call.busy.value = true
    await nextTick()
    expect(call.microphone.flush).toHaveBeenCalled()
    expect(call.state.value).toBe('thinking')
    call.speaking.value = true
    call.voicePhase.value = 'playing'
    call.busy.value = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(call.state.value).toBe('responding')
    expect(call.microphone.start).toHaveBeenCalledOnce()
    call.speaking.value = false
    call.voicePhase.value = 'idle'
    await vi.advanceTimersByTimeAsync(350)
    expect(call.microphone.start).toHaveBeenCalledTimes(2)
  })

  it('silenciar impede novas gravações até reativar o microfone', async () => {
    const call = setup()
    call.active.value = true
    await vi.advanceTimersByTimeAsync(350)
    call.toggleMute()
    await vi.advanceTimersByTimeAsync(1000)
    expect(call.microphone.cancel).toHaveBeenCalledOnce()
    expect(call.state.value).toBe('muted')
    expect(call.microphone.start).toHaveBeenCalledOnce()
    call.toggleMute()
    await vi.advanceTimersByTimeAsync(350)
    expect(call.microphone.start).toHaveBeenCalledTimes(2)
  })

  it('Digitar pausa a escuta, e Voltar retoma a ligação', async () => {
    const call = setup()
    call.active.value = true
    await vi.advanceTimersByTimeAsync(350)
    call.toggleTyping()
    await vi.advanceTimersByTimeAsync(1000)
    expect(call.state.value).toBe('typing')
    expect(call.microphone.cancel).toHaveBeenCalledOnce()
    expect(call.microphone.start).toHaveBeenCalledOnce()
    call.toggleTyping()
    await vi.advanceTimersByTimeAsync(350)
    expect(call.state.value).toBe('listening')
    expect(call.microphone.start).toHaveBeenCalledTimes(2)
  })

  it('encerrar antes da retomada cancela o timer e fecha o microfone', async () => {
    const call = setup()
    call.active.value = true
    await vi.advanceTimersByTimeAsync(100)
    call.active.value = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(call.microphone.start).not.toHaveBeenCalled()
    expect(call.microphone.hangUp).toHaveBeenCalledTimes(2)
  })

  it('um erro de microfone encerra a ligação sem tentar gravar novamente', async () => {
    const call = setup()
    call.active.value = true
    await vi.advanceTimersByTimeAsync(350)
    call.microphone.error.value = 'Sem acesso ao microfone.'
    await vi.advanceTimersByTimeAsync(1000)
    expect(call.end).toHaveBeenCalledOnce()
    expect(call.active.value).toBe(false)
    expect(call.microphone.start).toHaveBeenCalledOnce()
  })

  it('fechar a janela encerra a ligação e libera o microfone', async () => {
    const call = setup()
    call.active.value = true
    await vi.advanceTimersByTimeAsync(350)
    call.scope.stop()
    await vi.advanceTimersByTimeAsync(1000)
    expect(call.end).toHaveBeenCalledOnce()
    expect(call.microphone.phase.value).toBe('idle')
    expect(call.microphone.start).toHaveBeenCalledOnce()
  })
})
