/** Progresso da missão inteira, independente do estado da última resposta. */
export interface AgentMissionProgress {
  label: string
  completed: number
  total: number
  unit?: string
  status: 'active' | 'paused' | 'completed'
  updatedAt: number
}

export class MissionProgressValidationError extends Error {}

export function missionProgress(input: unknown, previous?: AgentMissionProgress, now = Date.now()): AgentMissionProgress {
  const fail = (message: string): never => { throw new MissionProgressValidationError(message) }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail('Envie um objeto de progresso.')
  const data = input as Record<string, unknown>
  if (Object.keys(data).some((key) => !['label', 'completed', 'total', 'unit', 'status'].includes(key))) return fail('Campo de progresso desconhecido.')
  const value = { ...previous, ...data }
  if (typeof value.label !== 'string' || !value.label.trim() || value.label.trim().length > 100) return fail('label deve ter de 1 a 100 caracteres.')
  if (!Number.isSafeInteger(value.total) || (value.total as number) <= 0) return fail('total deve ser um inteiro positivo.')
  if (!Number.isSafeInteger(value.completed) || (value.completed as number) < 0 || (value.completed as number) > (value.total as number)) return fail('completed deve ser um inteiro entre zero e total.')
  if (value.unit !== undefined && (typeof value.unit !== 'string' || !value.unit.trim() || value.unit.trim().length > 40)) return fail('unit deve ter de 1 a 40 caracteres.')
  const status = value.status === undefined ? 'active' : value.status
  if (status !== 'active' && status !== 'paused' && status !== 'completed') return fail('status deve ser active, paused ou completed.')
  if (status === 'completed' && value.completed !== value.total) return fail('Só conclua a missão quando completed for igual a total.')
  return {
    label: value.label.trim(), completed: value.completed as number, total: value.total as number,
    ...(typeof value.unit === 'string' ? { unit: value.unit.trim() } : {}), status, updatedAt: now
  }
}
