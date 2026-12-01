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
async function reportInstallations(ids: string[]) {
  if (!ids.length) return
  try { await ovseer.recordSkillInstallations(ids) }
  catch { /* Servidores antigos/rede indisponível: tentar novamente ao abrir a biblioteca. */ }
}
export async function listSkills(): Promise<LibrarySkill[]> {
  const installed = installer().installed()
  await reportInstallations(installed.map((s) => s.id))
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
    if (enabled) await reportInstallations([id])
  })
}
export function skillsNote(provider: string) {
  if (provider !== 'codex' && provider !== 'claude') return ''
  const info = agentApiInfo()
  const instructions = `<ovseer_skills>\nNesta conversa do Ovseer, use a Biblioteca de Skills do Ovseer por padrão para pedidos de criação ou edição de skills, mesmo quando o usuário disser apenas “crie uma skill”. Use as pastas nativas de skills do Codex ou Claude somente se o usuário pedir explicitamente uma skill local.\n` +
    `Use a API somente quando o usuário solicitar gerenciar skills. Criar ou editar publica o conteúdo para todos os usuários. Exclua senhas, tokens, dados pessoais e caminhos exclusivos deste computador. Só o autor pode editar. Se a operação na Biblioteca falhar, informe o erro e mantenha o destino solicitado.\n`
  if (!info) return `${instructions}A API local da Biblioteca de Skills está indisponível agora.\n</ovseer_skills>`
  const base = `http://127.0.0.1:${info.port}/skills`
  return instructions +
    `Base: ${base}. Cabeçalho: Authorization: Bearer ${info.token}. JSON: Content-Type: application/json.\n` +
    `GET ${base}: catálogo. GET /{id}: conteúdo. POST ${base}: criar. PUT /{id}: editar com version atual.\n` +
    `Corpo: {"name":"nome-com-hifens","description":"Quando usar","instructions":"Instruções em Markdown","providers":["codex","claude"],"files":[{"path":"references/guia.md","content":"Conteúdo"}]}. Não envie SKILL.md em files; o app gera o arquivo. Até 20 arquivos de texto em scripts/, references/ ou assets/, 48 KB no total.\n` +
    `POST /{id}/enable com {"enabled":true|false}: ativar ou desativar só neste computador, quando solicitado.\n` +
    `Confirme a criação ou edição somente após uma resposta de sucesso da API.\n` +
    `Skills ativadas: leia o SKILL.md indicado quando a tarefa corresponder à descrição.\n${installer().catalogNote(provider) || '(nenhuma)'}\n</ovseer_skills>`
}
