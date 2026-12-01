import { app } from 'electron'
import os from 'node:os'
import { SkillInstaller } from './skillInstaller'
import { getSettings } from './settings'
import * as ovseer from './ovseer'
import { validateSkillInput, type LibrarySkill, type SharedSkill, type SkillSummary } from '../shared/skills'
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
/**
 * Traz para este computador a versão atual de cada skill instalada que mudou na biblioteca. Roda sozinho (ao abrir
 * o app, de tempos em tempos e ao consultar a biblioteca): quem instalou uma skill recebe as edições do autor sem
 * precisar pedir. Uma skill que falhar não impede as outras e é tentada de novo na próxima vez.
 * Devolve os nomes das que foram atualizadas.
 */
export function syncInstalledSkills(catalog?: SkillSummary[]): Promise<string[]> {
  return exclusive(async () => {
    const local = installer()
    const installed = local.installed()
    if (!installed.length) return []
    const current = catalog ?? await ovseer.sharedSkills()
    const updated: string[] = []
    for (const mine of installed) {
      const latest = current.find((s) => s.id === mine.id)
      if (!latest || latest.version <= mine.version) continue
      try {
        local.set(await readSkill(mine.id), true)
        updated.push(latest.name)
      } catch (e) { console.warn(`Não consegui atualizar a skill ${mine.name}:`, e) }
    }
    return updated
  })
}
export async function listSkills(): Promise<LibrarySkill[]> {
  await reportInstallations(installer().installed().map((s) => s.id))
  const catalog = await ovseer.sharedSkills()
  await syncInstalledSkills(catalog).catch((e) => console.warn('Não consegui atualizar as skills instaladas:', e))
  const installed = installer().installed()
  return catalog.map((s) => ({ ...s, enabled: installed.some((i) => i.id === s.id), installedVersion: installed.find((i) => i.id === s.id)?.version }))
}
export const readSkill = (id: string) => ovseer.sharedSkill(id)
export const createSkill = (input: unknown) => ovseer.createSharedSkill(validateSkillInput(input))
/** Publica a edição; se o autor tem a skill instalada aqui, a cópia local já passa para a versão nova */
export async function updateSkill(id: string, input: unknown, version: number): Promise<SharedSkill> {
  const updated = await ovseer.updateSharedSkill(id, validateSkillInput(input), version)
  await exclusive(async () => {
    const local = installer()
    if (local.installed().some((s) => s.id === id)) local.set(updated, true)
  }).catch((e) => console.warn(`Não consegui atualizar a cópia local da skill ${updated.name}:`, e))
  return updated
}

/** De quanto em quanto tempo o app confere se as skills instaladas mudaram na biblioteca */
const UPDATE_INTERVAL_MS = 15 * 60_000
let updateTimers: ReturnType<typeof setTimeout>[] = []
/** Mantém as skills instaladas em dia: confere logo depois de abrir o app e, daí em diante, a cada 15 minutos */
export function startSkillUpdates() {
  stopSkillUpdates()
  // sem conta conectada ou sem rede a consulta falha: fica para a próxima
  const run = () => void syncInstalledSkills().catch(() => undefined)
  updateTimers = [setTimeout(run, 10_000), setInterval(run, UPDATE_INTERVAL_MS)]
  for (const timer of updateTimers) timer.unref()
}
export function stopSkillUpdates() {
  for (const timer of updateTimers) clearTimeout(timer)
  updateTimers = []
}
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
