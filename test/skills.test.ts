import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SkillInstaller } from '../src/main/skillInstaller'
import { skillMarkdown, validateSkillInput, type SharedSkill } from '../src/shared/skills'

const skill: SharedSkill = { id: '12345678-1234-4234-8234-123456789012', name: 'revisar-api', description: 'Revise APIs quando solicitado.', instructions: 'Leia o código e confira as permissões.', providers: ['codex', 'claude'], files: [{ path: 'references/checklist.md', content: 'Confira o acesso por usuário.' }], authorId: 'a', authorName: 'Autor', version: 1, updatedAt: '2026-11-30T12:00:00Z' }
const roots: string[] = []
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })))
function setup() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'ovseer-skills-')); roots.push(root)
  const home = path.join(root, 'home'), data = path.join(root, 'data')
  const installer = new SkillInstaller(data, home, 'https://app.ovseer.test')
  const dir = (provider: 'codex' | 'claude') => {
    const base = path.join(home, provider === 'codex' ? '.agents' : '.claude', 'skills')
    return path.join(base, readdirSync(base).find((n) => n.startsWith('ovseer-'))!)
  }
  return { root, home, data, installer, dir }
}
describe('conteúdo das skills compartilhadas', () => {
  it('gera SKILL.md com metadados literais, sem permitir campos adicionais no YAML', () => {
    const input = validateSkillInput({ ...skill, description: 'Quando usar\nname: outro' })
    expect(skillMarkdown(input)).toContain('description: "Quando usar\\nname: outro"')
    expect(skillMarkdown(input)).toContain('\nname: revisar-api\n')
  })
  it.each(['../outside', 'scripts/../../outside', 'scripts/CON', 'scripts/a.', 'scripts/a\\b', '/scripts/a', 'SKILL.md', 'scripts/../a'])('recusa caminho inválido: %s', (file) => {
    expect(() => validateSkillInput({ ...skill, files: [{ path: file, content: 'x' }] })).toThrow()
  })
  it('recusa conteúdo excessivo, provedores desconhecidos e conflitos entre arquivos e pastas', () => {
    expect(() => validateSkillInput({ ...skill, providers: ['outro'] })).toThrow()
    expect(() => validateSkillInput({ ...skill, files: [{ path: 'scripts/a', content: 'x'.repeat(50000) }] })).toThrow()
    for (const second of ['scripts/A', 'scripts/a/b']) expect(() => validateSkillInput({ ...skill, files: [{ path: 'scripts/a', content: '' }, { path: second, content: '' }] })).toThrow()
  })
})
describe('instalação no Codex e Claude', () => {
  it('instala, atualiza removendo arquivos antigos e desativa os dois sem afetar skills pessoais', () => {
    const { home, data, installer, dir } = setup()
    const personal = path.join(home, '.claude', 'skills', 'minha-skill')
    mkdirSync(personal, { recursive: true }); writeFileSync(path.join(personal, 'SKILL.md'), 'pessoal')
    installer.set(skill, true)
    for (const p of ['codex', 'claude'] as const) {
      expect(readFileSync(path.join(dir(p), 'SKILL.md'), 'utf8')).toBe(skillMarkdown({ ...skill, name: path.basename(dir(p)), description: `${skill.name}: ${skill.description}` }))
      expect(readFileSync(path.join(dir(p), 'references/checklist.md'), 'utf8')).toContain('usuário')
    }
    const targets = [dir('codex'), dir('claude')]
    const next = { ...skill, version: 2, instructions: 'Instruções atualizadas.', files: [] }
    installer.set(next, true)
    for (const target of targets) expect(existsSync(path.join(target, 'references/checklist.md'))).toBe(false)
    expect(new SkillInstaller(data, home, 'https://app.ovseer.test').installed()[0].version).toBe(2)
    expect(installer.catalogNote('claude')).toContain('SKILL.md')
    installer.set(next, false)
    expect(installer.installed()).toEqual([])
    for (const target of targets) expect(existsSync(target)).toBe(false)
    expect(readFileSync(path.join(personal, 'SKILL.md'), 'utf8')).toBe('pessoal')
  })
  it('respeita a compatibilidade e não compartilha ativação entre servidores', () => {
    const { home, data, installer } = setup()
    installer.set({ ...skill, providers: ['claude'] }, true)
    expect(existsSync(path.join(home, '.agents'))).toBe(false)
    expect(new SkillInstaller(data, home, 'https://outro.test').installed()).toEqual([])
    expect(installer.catalogNote('codex')).toBe('')
  })
  it('recusa diretório adulterado sem apagar o conteúdo de outra origem', () => {
    const { installer, dir } = setup()
    installer.set(skill, true)
    const target = dir('codex')
    writeFileSync(path.join(target, '.ovseer-skill.json'), '{}')
    expect(() => installer.set(skill, false)).toThrow('não gerenciados')
    expect(existsSync(path.join(target, 'SKILL.md'))).toBe(true)
  })
  it('recusa link para outra pasta e mantém a versão anterior nos dois provedores', () => {
    const { root, installer, dir } = setup()
    installer.set(skill, true)
    const target = dir('claude'), outside = path.join(root, 'outside')
    mkdirSync(outside); writeFileSync(path.join(outside, 'preservar'), 'pessoal')
    rmSync(target, { recursive: true }); symlinkSync(outside, target, 'junction')
    expect(() => installer.set({ ...skill, version: 2 }, true)).toThrow('link externo')
    expect(installer.installed()[0].version).toBe(1)
    expect(readFileSync(path.join(outside, 'preservar'), 'utf8')).toBe('pessoal')
  })
})
