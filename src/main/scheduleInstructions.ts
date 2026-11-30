import { createHash } from 'node:crypto'
import type { ScheduledTask } from '../shared/schedules'
import type { AgentApiInfo } from './agentApi'

/** Revisão somente das instruções, independente do histórico de execuções. */
export function scheduleInstructions(task: Pick<ScheduledTask, 'id' | 'name' | 'prompt'>) {
  const { id, name, prompt } = task
  const revision = createHash('sha256').update(JSON.stringify([name, prompt])).digest('hex').slice(0, 16)
  return { id, name, revision, prompt }
}

export function scheduledPrompt(task: ScheduledTask, api: AgentApiInfo | null): string {
  if (!api) return `Tarefa periódica: ${task.name}\n\n${task.prompt}`
  const { revision } = scheduleInstructions(task)
  const url = `http://127.0.0.1:${api.port}/schedules/${encodeURIComponent(task.id)}/instructions`
  return `Execução agendada: ${task.name} · revisão ${revision}.\n` +
    `Execute esta rodada. Se não tiver as instruções desta revisão no contexto, consulte GET ${url} com Authorization da nota de agendamentos. Siga a definição atual e retome do ponto registrado na rotina.`
}
