/**
 * Contrato das "consciências" de agentes (também usado pelo servidor): o contexto de uma conversa, escrito pelo
 * próprio agente e salvo com um nome na conta do usuário, para continuar o mesmo assunto em outra conversa.
 */
export interface ConsciousnessInput {
  /** Nome dado pelo usuário; salvar de novo com o mesmo nome substitui a anterior */
  name: string
  /** O documento escrito pelo agente (Markdown) */
  content: string
  /** Pasta do projeto da conversa de origem */
  project?: string
}
export interface Consciousness extends ConsciousnessInput {
  id: string
  createdAt: string
  updatedAt: string
}
/** O que a lista traz: tudo menos o documento */
export type ConsciousnessSummary = Omit<Consciousness, 'content'>

export const CONSCIOUSNESS_NAME_MAX = 80
/** O pedido inteiro cabe no limite padrão de JSON do servidor (100 KB) */
export const CONSCIOUSNESS_MAX_BYTES = 90_000

export function validateConsciousnessInput(raw: unknown): ConsciousnessInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Informe os dados da consciência.')
  const x = raw as Record<string, unknown>
  const valid = (value: unknown): value is string => typeof value === 'string' && !value.includes('\0')
  if (!valid(x.name) || !x.name.trim() || x.name.trim().length > CONSCIOUSNESS_NAME_MAX || /[\r\n]/.test(x.name)) {
    throw new Error(`Dê um nome à consciência, com até ${CONSCIOUSNESS_NAME_MAX} caracteres.`)
  }
  if (!valid(x.content) || !x.content.trim()) throw new Error('A consciência está vazia.')
  if (x.project !== undefined && (!valid(x.project) || x.project.length > 200)) throw new Error('Projeto inválido.')
  const result: ConsciousnessInput = { name: x.name.trim(), content: x.content.trim() }
  if (typeof x.project === 'string' && x.project.trim()) result.project = x.project.trim()
  if (new TextEncoder().encode(JSON.stringify(result)).length > CONSCIOUSNESS_MAX_BYTES) throw new Error('A consciência passa do limite de 90 KB.')
  return result
}
