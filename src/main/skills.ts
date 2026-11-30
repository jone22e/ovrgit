import { app } from 'electron'
import os from 'node:os'
import { SkillInstaller } from './skillInstaller'
import { getSettings } from './settings'
import * as ovseer from './ovseer'
import { validateSkillInput, type LibrarySkill, type SharedSkill } from '../shared/skills'
import { agentApiInfo } from './agentApi'

const installer = () => new SkillInstaller(app.getPath('userData'), os.homedir(), getSettings().ovseerUrl)
let queue: Promise<unknown> = Promise.resolve()
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const task = queue.then(fn)
  queue = task.catch(() => {})
  return task
}
export async function listSkills(): Promise<LibrarySkill[]> {
  const installed = installer().installed()
  return (await ovseer.sharedSkills()).map((s) => ({ ...s, enabled: installed.some((i) => i.id === s.id), installedVersion: installed.find((i) => i.id === s.id)?.version }))
}
export const readSkill = (id: string) => ovseer.sharedSkill(id)
export const createSkill = (input: unknown) => ovseer.createSharedSkill(validateSkillInput(input))
export const updateSkill = (id: string, input: unknown, version: number) => ovseer.updateSharedSkill(id, validateSkillInput(input), version)
export function enableSkill(id: string, enabled: boolean): Promise<void> {
  return exclusive(async () => {
    const local = installer()
    const skill: SharedSkill = !enabled ? local.installed().find((s) => s.id === id) ?? await readSkill(id) : await readSkill(id)
    local.set(skill, enabled)
  })
}
export function skillsNote(provider: string) {
  const info = agentApiInfo()
  if (!info || !['codex', 'claude'].includes(provider)) return ''
  const base = `http://127.0.0.1:${info.port}/skills`
  return `<ovseer_skills>\nO Ovseer tem uma biblioteca de skills compartilhada com todos os usuários.\n` +
    `Use a API somente para gerenciar skills quando o usuário solicitar. Criar ou editar publica o conteúdo para todos; não inclua senhas, tokens, dados pessoais nem caminhos exclusivos deste computador. Só o autor pode editar.\n` +
    `Base: ${base}. Cabeçalho: Authorization: Bearer ${info.token}. JSON: Content-Type: application/json.\n` +
    `GET ${base}: catálogo. GET /{id}: conteúdo. POST ${base}: criar. PUT /{id}: editar com version atual.\n` +
    `Corpo: {"name":"nome-com-hifens","description":"Quando usar","instructions":"Instruções em Markdown","providers":["codex","claude"],"files":[{"path":"references/guia.md","content":"Conteúdo"}]}. Não envie SKILL.md em files; o app gera o arquivo. Até 20 arquivos de texto em scripts/, references/ ou assets/, 48 KB no total.\n` +
    `POST /{id}/enable com {"enabled":true|false}: ativar ou desativar só neste computador, quando solicitado.\n` +
    `Skills ativadas: leia o SKILL.md indicado quando a tarefa corresponder à descrição.\n${installer().catalogNote(provider) || '(nenhuma)'}\n</ovseer_skills>`
}
