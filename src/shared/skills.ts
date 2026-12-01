/** Contrato da biblioteca pública do Ovseer (também usado pelo servidor). */
export interface SkillInput {
  name: string
  description: string
  instructions: string
  providers: ('codex' | 'claude')[]
  files: { path: string; content: string }[]
}
export interface SharedSkill extends SkillInput {
  id: string
  authorId: string
  authorName: string
  version: number
  updatedAt: string
  /** Contas únicas com instalação registrada; ausente em servidores antigos. */
  installCount?: number
}
export type SkillSummary = Omit<SharedSkill, 'instructions' | 'files'>
export interface LibrarySkill extends SkillSummary { enabled: boolean; installedVersion?: number }

export function validateSkillInput(raw: unknown): SkillInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Informe os dados da skill.')
  const x = raw as Record<string, unknown>
  const text = (key: string, max: number) => {
    const value = x[key]
    if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) throw new Error(`Campo ${key} inválido.`)
    return value.trim()
  }
  const name = text('name', 64)
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) throw new Error('Use letras minúsculas, números e hífens no nome.')
  const description = text('description', 500), instructions = text('instructions', 32768)
  const providers = x.providers ?? ['codex', 'claude']
  if (!Array.isArray(providers) || !providers.length || providers.some((p) => p !== 'codex' && p !== 'claude')) throw new Error('Escolha Codex, Claude ou ambos.')
  const rawFiles = x.files ?? []
  if (!Array.isArray(rawFiles) || rawFiles.length > 20) throw new Error('Use até 20 arquivos de apoio.')
  const seen = new Set<string>()
  const files = rawFiles.map((file: unknown) => {
    const f = file as { path?: unknown; content?: unknown } | null
    if (!f || typeof f.path !== 'string' || typeof f.content !== 'string' || f.content.includes('\0')) throw new Error('Arquivo de apoio inválido.')
    const parts = f.path.split('/')
    if (f.path.length > 240 || !['scripts', 'references', 'assets'].includes(parts[0]) || parts.length < 2 ||
      parts.some((p) => !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(p) || p.endsWith('.') || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p))) throw new Error('Caminho de apoio inválido: use scripts/, references/ ou assets/.')
    const folded = f.path.toLowerCase()
    if (seen.has(folded) || [...seen].some((p) => p.startsWith(`${folded}/`) || folded.startsWith(`${p}/`))) throw new Error('Há caminhos de arquivo duplicados ou conflitantes.')
    seen.add(folded)
    return { path: f.path, content: f.content }
  })
  const result: SkillInput = { name, description, instructions, providers: [...new Set(providers)], files }
  if (new TextEncoder().encode(JSON.stringify(result)).length > 48000) throw new Error('A skill passa do limite de 48 KB.')
  return result
}

export function skillMarkdown(skill: SkillInput): string {
  return `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.instructions}\n`
}
