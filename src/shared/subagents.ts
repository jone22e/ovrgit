import type { AgentBlock, AgentChatEvent } from './types'

export type SubagentStatus = 'live' | 'done' | 'error' | 'stopped'
export type SubagentBlock = AgentBlock | { kind: 'request'; text: string }
export interface SubagentSummary {
  id: string
  parentId?: string
  name: string
  /** Tarefa ou resultado observado, resumido para a lista; o nome técnico continua preservado. */
  task?: string
  provider: 'claude' | 'codex'
  nativeId?: string
  status: SubagentStatus
  activity?: string
  createdAt: number
  updatedAt: number
}
export interface SubagentDetail extends SubagentSummary {
  prompt?: string
  requests?: string[]
  result?: string
  blocks: SubagentBlock[]
}
export interface SubagentUpdate {
  id: string
  provider: 'claude' | 'codex'
  parentId?: string
  name?: string
  nativeId?: string
  prompt?: string
  result?: string
  status?: SubagentStatus
  activity?: string
  blocks?: SubagentBlock[]
  event?: Extract<AgentChatEvent, { type: 'text' | 'tool' | 'toolResult' | 'thinking' | 'done' }>
}

export const SUBAGENT_STATUS: Record<SubagentStatus, string> = {
  live: 'Trabalhando', done: 'Concluído', error: 'Falhou', stopped: 'Interrompido'
}

/** Usa texto registrado, sem traduzir nomes técnicos nem tratar conteúdo opaco como uma tarefa. */
export function subagentTask(text?: string): string | undefined {
  const value = text?.trim()
  if (!value || /^[A-Za-z0-9_=-]{100,}$/.test(value)) return undefined
  const lines = value.slice(0, 1500).split('\n').map((line) => line
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}\s+|[-*]\s+|\d+[.)]\s+)/, '')
    .replace(/[`*~]/g, '').trim()).filter(Boolean)
  while (lines[0] && /^(?:conclu[ií]do|pronto|feito|ok|done|completed)[.!:]?$/i.test(lines[0])) lines.shift()
  const task = (lines[0]?.endsWith(':') && lines[1] ? `${lines[0]} ${lines[1]}` : lines[0])?.replace(/\s+/g, ' ')
  return task ? task.length > 180 ? `${task.slice(0, 177).trimEnd()}…` : task : undefined
}

export function subagentTitle(agent: Pick<SubagentSummary, 'name' | 'task'>): string {
  if (agent.task) return agent.task
  const name = agent.name.trim()
  // Sem descrição registrada, apenas melhora a leitura do identificador existente.
  const readable = /^[\w-]+$/.test(name) ? name.replace(/[_-]+/g, ' ') : name
  return readable ? readable[0].toUpperCase() + readable.slice(1) : 'Subagente'
}

/** Pais desconhecidos ficam na raiz; ciclos não podem esconder nós ou recursar sem fim. */
export function subagentRows(list: SubagentSummary[], collapsed: Set<string> = new Set()): { agent: SubagentSummary; depth: number }[] {
  const rows: { agent: SubagentSummary; depth: number }[] = []
  const seen = new Set<string>()
  const ids = new Set(list.map((a) => a.id))
  function add(agent: SubagentSummary, depth: number) {
    if (seen.has(agent.id)) return
    seen.add(agent.id)
    rows.push({ agent, depth })
    const children = list.filter((a) => a.parentId === agent.id)
    if (collapsed.has(agent.id)) {
      const mark = (a: SubagentSummary) => {
        if (seen.has(a.id)) return
        seen.add(a.id)
        list.filter((x) => x.parentId === a.id).forEach(mark)
      }
      children.forEach(mark)
    } else children.forEach((a) => add(a, depth + 1))
  }
  list.filter((a) => !a.parentId || !ids.has(a.parentId)).forEach((a) => add(a, 0))
  list.filter((a) => !seen.has(a.id)).forEach((a) => add(a, 0))
  return rows
}
