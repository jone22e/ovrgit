import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { skillMarkdown, validateSkillInput, type SharedSkill } from '../shared/skills'

/** Só administra diretórios identificados como pertencentes a esta biblioteca. */
export class SkillInstaller {
  private namespace: string
  private file: string
  constructor(private dataDir: string, private home: string, server: string) {
    this.namespace = createHash('sha256').update(server.replace(/\/+$/, '')).digest('hex').slice(0, 12)
    this.file = path.join(dataDir, 'skills', this.namespace, 'installed.json')
  }
  installed(): SharedSkill[] {
    try { const data = JSON.parse(readFileSync(this.file, 'utf8')); return Array.isArray(data) ? data : [] } catch { return [] }
  }
  private target(id: string, provider: 'codex' | 'claude') {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Identificador de skill inválido.')
    return path.join(this.home, provider === 'codex' ? '.agents' : '.claude', 'skills', `ovseer-${this.namespace}-${id}`)
  }
  private assertOwned(dir: string, id: string) {
    if (!existsSync(dir)) return
    if (lstatSync(dir).isSymbolicLink()) throw new Error('O diretório da skill é um link externo.')
    let marker: { id?: string; namespace?: string } = {}
    try { marker = JSON.parse(readFileSync(path.join(dir, '.ovseer-skill.json'), 'utf8')) } catch { /* diretório de outra origem */ }
    if (marker.id !== id || marker.namespace !== this.namespace) throw new Error('Há arquivos não gerenciados pelo Ovseer nesse diretório.')
  }
  private save(list: SharedSkill[]) {
    mkdirSync(path.dirname(this.file), { recursive: true })
    writeFileSync(`${this.file}.tmp`, JSON.stringify(list), { mode: 0o600 })
    renameSync(`${this.file}.tmp`, this.file)
  }
  set(skill: SharedSkill, enabled: boolean) {
    const input = validateSkillInput(skill)
    if (!Number.isSafeInteger(skill.version) || skill.version < 1) throw new Error('Versão de skill inválida.')
    const providers = ['codex', 'claude'] as const
    const targets = providers.map((provider) => ({ provider, dir: this.target(skill.id, provider) }))
    for (const { dir } of targets) this.assertOwned(dir, skill.id)
    const staged: { dir: string; stage?: string; backup?: string; changed?: boolean }[] = []
    try {
      for (const { provider, dir } of targets) {
        const item: typeof staged[number] = { dir }
        staged.push(item)
        if (enabled && input.providers.includes(provider)) {
          mkdirSync(path.dirname(dir), { recursive: true })
          item.stage = mkdtempSync(path.join(path.dirname(dir), '.ovseer-stage-'))
          writeFileSync(path.join(item.stage, '.ovseer-skill.json'), JSON.stringify({ id: skill.id, namespace: this.namespace }))
          for (const file of input.files) {
            const target = path.join(item.stage, file.path)
            mkdirSync(path.dirname(target), { recursive: true })
            writeFileSync(target, file.content, { mode: 0o600 })
          }
          // O nome nativo acompanha o diretório e não disputa nomes com skills pessoais.
          const native = { ...input, name: path.basename(dir), description: `${input.name}: ${input.description}` }
          writeFileSync(path.join(item.stage, 'SKILL.md'), skillMarkdown(native), { mode: 0o600 })
        }
      }
      for (const item of staged) {
        if (existsSync(item.dir)) {
          item.backup = mkdtempSync(path.join(path.dirname(item.dir), '.ovseer-backup-'))
          rmSync(item.backup, { recursive: true })
          renameSync(item.dir, item.backup)
        }
        if (item.stage) renameSync(item.stage, item.dir)
        item.changed = true
      }
      this.save([...this.installed().filter((s) => s.id !== skill.id), ...(enabled ? [{ ...skill, ...input }] : [])])
    } catch (error) {
      for (const item of [...staged].reverse()) {
        if (item.changed) rmSync(item.dir, { recursive: true, force: true })
        if (item.backup && existsSync(item.backup)) renameSync(item.backup, item.dir)
      }
      throw error
    } finally {
      for (const item of staged) {
        if (item.stage) rmSync(item.stage, { recursive: true, force: true })
        if (item.backup) rmSync(item.backup, { recursive: true, force: true })
      }
    }
  }
  catalogNote(provider: string) {
    return this.installed().filter((s) => s.providers.includes(provider as 'codex' | 'claude')).map((s) =>
      `- ${s.name} (v${s.version}): ${s.description}\n  SKILL.md: ${path.join(this.target(s.id, provider as 'codex' | 'claude'), 'SKILL.md')}`
    ).join('\n')
  }
}
