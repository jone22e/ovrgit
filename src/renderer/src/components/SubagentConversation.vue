<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { SUBAGENT_STATUS, subagentTitle, type SubagentBlock, type SubagentDetail, type SubagentSummary } from '@shared/subagents'
import type { AgentSnapshot } from '@shared/types'
import { api, state } from '../store'
import Icon from './Icon.vue'

const props = defineProps<{ parent: AgentSnapshot; agent: SubagentSummary }>()
const emit = defineEmits<{ close: [] }>()
const detail = ref<SubagentDetail | null>(null)
const failure = ref('')
const unavailable = ref(false)
const scroll = ref<HTMLElement>()
const back = ref<HTMLButtonElement>()
let request = 0
let timer: ReturnType<typeof setTimeout> | undefined
const markdown = new Map<string, string>()
function md(text: string) {
  const cached = markdown.get(text)
  if (cached !== undefined) return cached
  if (markdown.size >= 600) markdown.clear()
  const html = DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true }), { FORBID_TAGS: ['img'] })
  markdown.set(text, html)
  return html
}

const simplify = (text: string) => text.replace(/[*_\x60#>]+/g, '').replace(/\s+/g, ' ').trim()
const blocks = computed<SubagentBlock[]>(() => {
  const current = detail.value
  if (!current) return []
  const requests = new Set(current.blocks.flatMap((b) => b.kind === 'request' ? [simplify(b.text)] : []))
  const earlier = [current.prompt, ...(current.requests ?? [])].flatMap((text): SubagentBlock[] => {
    if (!text?.trim() || /^[A-Za-z0-9_=-]{100,}$/.test(text.trim()) || requests.has(simplify(text))) return []
    return [{ kind: 'request', text }]
  })
  return [...earlier, ...current.blocks]
})
const result = computed(() => {
  const text = detail.value?.result
  if (!text || props.agent.status === 'live' || /^[A-Za-z0-9_=-]{100,}$/.test(text.trim())) return ''
  const answer = blocks.value.filter((block) => block.kind === 'text').at(-1)
  return answer?.kind === 'text' && simplify(answer.text).startsWith(simplify(text)) ? '' : text
})

async function load() {
  const version = ++request
  try {
    const value = await api.agentSubagent(props.parent.uid, props.agent.id)
    if (request !== version) return
    const el = scroll.value
    const follow = !detail.value || (!!el && el.scrollHeight - el.scrollTop - el.clientHeight < 60)
    detail.value = value
    failure.value = ''
    unavailable.value = !value
    if (follow) {
      await nextTick()
      if (version === request && scroll.value) scroll.value.scrollTop = scroll.value.scrollHeight
    }
  } catch (e) {
    if (request === version) failure.value = String((e as Error).message ?? e)
  }
}
watch(() => props.agent.updatedAt, () => {
  if (timer) return
  timer = setTimeout(() => { timer = undefined; void load() }, 150)
})
onMounted(() => {
  back.value?.focus({ preventScroll: true })
  void load()
})
onUnmounted(() => { request++; clearTimeout(timer) })
function followLink(event: MouseEvent) {
  const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]')
  if (!link) return
  event.preventDefault()
  if (/^https?:/i.test(link.href)) void api.openExternal(link.href)
}
</script>

<template>
  <section class="conversation" :style="{ '--agent-size': `${state.settings?.agentFontSize ?? 14}px` }" :aria-label="subagentTitle(agent)">
    <header class="bar">
      <button ref="back" type="button" class="ghost icon back" :title="$t('Voltar à conversa principal')" :aria-label="$t('Voltar à conversa principal')" @click="emit('close')">
        <Icon name="chevron" :size="16" />
      </button>
      <div class="heading">
        <strong class="ellipsis" :title="subagentTitle(agent)">{{ subagentTitle(agent) }}</strong>
        <small class="ellipsis">{{ parent.title }} · {{ agent.provider === 'claude' ? 'Claude' : 'Codex' }}</small>
      </div>
      <span class="status" :class="agent.status"><i />{{ $t(SUBAGENT_STATUS[agent.status]) }}</span>
    </header>

    <div ref="scroll" class="scroll" @click="followLink">
      <div class="messages">
        <p v-if="failure" class="faint" role="alert">{{ failure }}</p>
        <p v-else-if="unavailable" class="faint">{{ $t('Esta execução não está disponível nesta conversa.') }}</p>
        <p v-else-if="!detail" class="faint">{{ $t('Carregando execução…') }}</p>
        <template v-for="(block, index) in blocks" :key="block.kind === 'tool' ? block.id : index">
          <div v-if="block.kind === 'request'" class="request">
            <small>{{ $t('Pedido recebido') }}</small>
            <div class="md" v-html="md(block.text)" />
          </div>
          <div v-else-if="block.kind === 'text'" class="md answer" v-html="md(block.text)" />
          <details v-else-if="block.kind === 'tool'" class="tool">
            <summary>
              <Icon name="chevron" :size="12" class="caret" />
              <Icon name="terminal" :size="13" />
              <strong>{{ block.title }}</strong>
              <span v-if="block.ok !== null" :class="block.ok ? 'ok' : 'bad'">{{ block.ok ? '✓' : '✗' }}</span>
            </summary>
            <pre v-if="block.detail">{{ block.detail }}</pre>
            <pre v-if="block.output">{{ block.output }}</pre>
          </details>
        </template>
        <div v-if="result" class="answer">
          <small>{{ $t('Resultado informado ao principal') }}</small>
          <div class="md" v-html="md(result)" />
        </div>
        <p v-if="detail && !blocks.length && !result" class="faint">{{ $t('O CLI ainda não enviou mensagens internas deste subagente.') }}</p>
        <p v-if="detail && agent.status === 'live'" class="activity"><span class="spinner" />{{ $t(agent.activity || SUBAGENT_STATUS.live) }}</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.conversation { display: flex; flex: 1; min-height: 0; min-width: 0; flex-direction: column; background: var(--bg); }
.bar { display: flex; align-items: center; gap: 9px; padding: 10px 12px; border-bottom: 1px solid var(--border); background: var(--panel); }
.back { flex: none; }
.back svg { transform: rotate(180deg); }
.heading { display: grid; gap: 3px; flex: 1; min-width: 0; }
.heading small, .answer > small, .request > small { color: var(--muted); font-size: 11px; }
.status { display: inline-flex; align-items: center; gap: 5px; color: var(--muted); font-size: 11px; flex: none; }
.status i { width: 6px; height: 6px; border-radius: 50%; background: var(--faint); }
.status.live i { background: var(--accent); }
.status.done i { background: var(--add); }
.status.error i { background: var(--del); }
.scroll { flex: 1; min-height: 0; overflow: auto; }
.messages { display: flex; flex-direction: column; gap: 14px; max-width: 880px; margin: 0 auto; padding: 20px 16px; }
.request { align-self: end; max-width: 90%; min-width: 0; padding: 10px 13px; border: 1px solid var(--border); border-radius: 12px 12px 4px 12px; background: var(--panel); }
.request > small, .answer > small { display: block; margin-bottom: 5px; }
.md { min-width: 0; overflow-wrap: anywhere; font-size: var(--agent-size); line-height: 1.6; user-select: text; }
.md :deep(p) { margin: 0 0 9px; }
.md :deep(p:last-child) { margin-bottom: 0; }
.md :deep(a) { color: var(--accent); }
.md :deep(table) { display: block; max-width: 100%; overflow-x: auto; }
.md :deep(pre), .tool pre { padding: 9px; border-radius: 7px; background: var(--panel-2); white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.55 var(--mono); user-select: text; }
.tool { border: 1px solid var(--border); border-radius: 8px; font-size: 12px; }
.tool summary { display: flex; align-items: center; gap: 7px; min-height: 32px; padding: 4px 8px; color: var(--muted); cursor: pointer; }
.tool summary::-webkit-details-marker { display: none; }
.tool summary strong { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.tool[open] .caret { transform: rotate(90deg); }
.tool pre { margin: 4px 8px 8px; max-height: 270px; overflow: auto; }
.tool .ok { color: var(--add); }
.tool .bad { color: var(--del); }
.activity { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--muted); font-size: 12px; }
</style>
