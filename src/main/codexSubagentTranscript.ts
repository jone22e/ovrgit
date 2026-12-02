import type { SubagentBlock } from '../shared/subagents'

type ToolBlock = Extract<SubagentBlock, { kind: 'tool' }>

function visibleText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.flatMap((part) => typeof part?.text === 'string' ? [part.text] : []).join('\n')
}

/** O fork inclui eventos do pai. Só abre a leitura com um evento que identifica o filho. */
export class CodexSubagentTranscript {
  readonly blocks: SubagentBlock[] = []
  revision = 0
  activity?: string
  private own = false

  constructor(private threadId: string, private agentPath?: string) {}

  apply(type: string | undefined, p: Record<string, unknown>) {
    if (type === 'event_msg' && p.type === 'task_started') this.activity = undefined
    const incoming = type === 'response_item' && p.type === 'agent_message' &&
      !!this.agentPath && p.recipient === this.agentPath && p.author !== this.agentPath
    if (!this.own && (incoming || (type === 'event_msg' && p.thread_id === this.threadId))) this.own = true
    if (!this.own || type !== 'response_item') return

    if (incoming) {
      const raw = visibleText(p.content).trim()
      const text = raw.startsWith('Message Type:') ? raw.split(/\nPayload:[ \t]*(?:\n|$)/, 2)[1]?.trim() : raw
      if (text) this.push({ kind: 'request', text: text.slice(0, 100_000) })
    } else if (p.type === 'message' && p.role === 'assistant') {
      const text = visibleText(p.content).trim()
      if (text) {
        this.push({ kind: 'text', text: text.slice(-100_000) })
        this.activity = 'Escrevendo'
      }
    } else if ((p.type === 'function_call' || p.type === 'custom_tool_call') && typeof p.call_id === 'string' && typeof p.name === 'string') {
      if (this.tool(p.call_id)) return
      const detail = (typeof p.arguments === 'string' ? p.arguments : typeof p.input === 'string' ? p.input : '').slice(0, 16_000)
      this.push({ kind: 'tool', id: p.call_id, name: p.name, title: p.name, detail, ok: null, open: false })
      this.activity = p.name
    } else if ((p.type === 'function_call_output' || p.type === 'custom_tool_call_output') && typeof p.call_id === 'string') {
      const tool = this.tool(p.call_id)
      if (!tool) return
      tool.output = visibleText(p.output).slice(-24_000)
      this.revision++
    }
  }

  private tool(id: string): ToolBlock | undefined {
    return this.blocks.find((b): b is ToolBlock => b.kind === 'tool' && b.id === id)
  }

  private push(block: SubagentBlock) {
    if (this.blocks.length === 500) this.blocks.shift()
    this.blocks.push(block)
    this.revision++
  }
}
