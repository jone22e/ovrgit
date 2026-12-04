import { EventEmitter } from 'node:events'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentSnapshot } from '../src/shared/types'
import type { OpenAgent } from '../src/main/openAgents'

const userData = mkdtempSync(path.join(tmpdir(), 'ovseer-agent-restore-'))
const snapshotFile = path.join(userData, 'open-agents.json')
const area = { x: 0, y: 0, width: 1600, height: 1000 }
let opened = 0
let failAt = 0

class Host extends EventEmitter {
  visible = false
  close = () => { this.emit('closed') }
  webContents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler: vi.fn(), setBackgroundThrottling: vi.fn(), send: vi.fn(), isDestroyed: () => false
  })
  constructor() {
    super()
    if (++opened === failAt) throw new Error('Falha temporária ao criar a janela')
  }
  loadFile = async () => undefined
  loadURL = async () => undefined
  setTitle = vi.fn()
  isDestroyed = () => false
  isMinimized = () => false
  isFullScreen = () => false
  isVisible = () => this.visible
  getBounds = () => area
}

vi.mock('electron', () => ({
  app: { getPath: () => userData, getAppPath: () => userData, setBadgeCount: vi.fn() },
  BrowserWindow: Host,
  webContents: { getAllWebContents: () => [] },
  Notification: { isSupported: () => false },
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ workArea: area }),
    getDisplayMatching: () => ({ workArea: area })
  }
}))
vi.mock('../src/main/cli', () => ({
  runCli: vi.fn(async () => ({ code: 0, stdout: 'main', stderr: '' })),
  findBinary: vi.fn(async (name: string) => name),
  needsShell: () => false
}))
vi.mock('node:child_process', { spy: true })

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetModules()
  opened = 0
  failAt = 0
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
})
afterAll(() => rmSync(userData, { recursive: true, force: true }))

function seed(): OpenAgent[] {
  const agents: OpenAgent[] = Array.from({ length: 30 }, (_, i) => ({
    provider: 'codex', model: '', effort: 'high', mode: 'full', cwd: userData,
    sessionId: `session-${i.toString().padStart(4, '0')}`, floating: true,
    order: { status: i % 2 ? 'done' : 'waiting', lastTurnId: `turn-${i}`, since: 100 + i, interactedAt: 50 + i }
  }))
  writeFileSync(snapshotFile, JSON.stringify({ agents }))
  writeFileSync(path.join(userData, 'agent-order.json'), JSON.stringify({
    items: Object.fromEntries(agents.map((a, i) => [a.sessionId!, { turnId: a.order!.lastTurnId, rank: 100 - i }]))
  }))
  return agents
}
const saved = (): OpenAgent[] => JSON.parse(readFileSync(snapshotFile, 'utf8')).agents

it('1,5x é exclusivo da conversa escolhida, sem afetar agentes abertos ou conversas novas', async () => {
  const agents = await import('../src/main/agentChat')
  const opts = { provider: 'codex' as const, model: '', effort: 'high' as const, mode: 'full' as const, cwd: userData, hidden: true }
  const a = await agents.openAgentWindow(opts)
  const b = await agents.openAgentWindow(opts)
  expect(agents.setAgentFast(a.uid, true)).toBe(true)
  expect(agents.agentInfo(a.uid)?.fast).toBe(true)
  expect(agents.agentInfo(b.uid)?.fast).toBe(false)
  const fresh = await agents.openAgentWindow(opts)
  expect(agents.agentInfo(fresh.uid)?.fast).toBe(false)
  agents.setAgentFast(b.uid, true)
  agents.setAgentFast(a.uid, false)
  expect(agents.agentInfo(b.uid)?.fast).toBe(true)
  expect(agents.agentInfo(a.uid)?.fast).toBe(false)
  await agents.newChat(b.uid)
  expect(agents.agentInfo(b.uid)?.fast).toBe(false)
})

it('restaura mais de 24 conversas e conserva a ordem mesmo com telas carregando em outra sequência', async () => {
  const before = seed()
  const agents = await import('../src/main/agentChat')
  expect(await agents.restoreOpenAgents()).toBe(30)
  const infos = agents.agentWindowInfos()
  for (const info of [...infos].reverse()) {
    const original = before.find((a) => a.sessionId === info.sessionId)!
    agents.reportSnapshot(info.uid, {
      ...info, ...original.order, since: 9999, interactedAt: 9999,
      lastUser: 'Pedido', modelId: '', title: 'Conversa'
    } as AgentSnapshot)
  }
  const snaps = agents.agentSnapshots()
  expect(snaps.map(({ since, interactedAt }) => ({ since, interactedAt })))
    .toEqual(before.map((a) => ({ since: a.order!.since, interactedAt: a.order!.interactedAt })))
  expect(snaps.filter((a) => a.status === 'done').map((a) => a.doneOrder))
    .toEqual(before.flatMap((a, i) => a.order!.status === 'done' ? [100 - i] : []))

  agents.shutdownAgents()
  expect(saved()).toEqual(before)
  // Fechar o app e abrir novamente usa os mesmos horários e mantém todas as conversas.
  vi.resetModules()
  const reopened = await import('../src/main/agentChat')
  expect(await reopened.restoreOpenAgents()).toBe(30)
  expect(saved()).toEqual(before)
})

it('uma falha temporária de abertura não apaga a conversa dos próximos reinícios', async () => {
  const before = seed()
  failAt = 5
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const agents = await import('../src/main/agentChat')
  expect(await agents.restoreOpenAgents()).toBe(29)
  expect(error).toHaveBeenCalledWith('Não consegui reabrir um agente:', 'Falha temporária ao criar a janela')
  expect(saved()).toHaveLength(30)
  expect(saved()).toContainEqual(before[4])
  agents.shutdownAgents()

  vi.resetModules()
  failAt = 0
  const reopened = await import('../src/main/agentChat')
  expect(await reopened.restoreOpenAgents()).toBe(30)
  expect(reopened.agentWindows().sort()).toEqual(before.map((a) => a.sessionId!).sort())
})

it('sair enquanto restaura não substitui o retrato completo por uma lista parcial', async () => {
  const before = seed()
  const cli = await import('../src/main/cli')
  let release!: () => void
  vi.mocked(cli.runCli).mockImplementationOnce(() => new Promise((resolve) => {
    release = () => resolve({ code: 0, stdout: 'main', stderr: '' })
  }))
  const agents = await import('../src/main/agentChat')
  const restoring = agents.restoreOpenAgents()
  agents.shutdownAgents()
  release()
  await restoring
  expect(saved()).toEqual(before)
  expect(agents.agentWindowInfos()).toHaveLength(1)
})

it('entrega agendada não pode trocar a sessão da janela nem executar depois de invalidada', async () => {
  const agents = await import('../src/main/agentChat')
  const info = await agents.openAgentWindow({ provider: 'codex', model: '', effort: 'high', mode: 'full', cwd: userData,
    hidden: true, resumeId: 'session-origin' })
  const action = { type: 'scheduled' as const, runId: 'run-id', sessionId: 'another-session', text: 'Confira erros', model: '', effort: 'high' as const, mode: 'full' as const }
  agents.deliverScheduledMessage(info.uid, action)
  await expect(agents.sendToAgent(info.uid, action.text, { ...action, scheduledRun: { id: action.runId, sessionId: action.sessionId } })).rejects.toThrow('conversa mudou')
  agents.releaseScheduledMessage(action.runId)
  await expect(agents.sendToAgent(info.uid, action.text, { ...action, scheduledRun: { id: action.runId, sessionId: 'session-origin' } })).rejects.toThrow('pendente')
  expect(agents.agentInfo(info.uid)?.sessionId).toBe('session-origin')
})

it('a conversa original retomada pelo agendamento permanece na restauração normal do app', async () => {
  const agents = await import('../src/main/agentChat')
  await agents.openAgentWindow({ provider: 'codex', model: '', effort: 'high', mode: 'plan', cwd: userData,
    hidden: true, resumeId: 'session-origin' })
  agents.shutdownAgents()
  expect(saved()).toEqual([expect.objectContaining({ sessionId: 'session-origin' })])
})

it('detecta trabalho em uma conversa oculta até ela parar de rodar', async () => {
  const agents = await import('../src/main/agentChat')
  const { uid } = await agents.openAgentWindow({ provider: 'codex', model: '', effort: 'high', mode: 'full', cwd: userData, hidden: true })
  expect(agents.hasWorkingAgents()).toBe(false)
  agents.reportStatus(uid, 'live')
  expect(agents.hasWorkingAgents()).toBe(true)
  agents.reportStatus(uid, 'waiting')
  expect(agents.hasWorkingAgents()).toBe(false)
  agents.reportStatus(uid, 'done')
  expect(agents.hasWorkingAgents()).toBe(false)
})

it('o Codex recebe o destino padrão e a API de skills mesmo nos pedidos seguintes da mesma sessão', async () => {
  const api = await import('../src/main/agentApi')
  vi.spyOn(api, 'agentApiInfo').mockReturnValue({ port: 12345, token: 'token-do-teste' })
  const chrome = await import('../src/main/chromeExtension')
  vi.spyOn(chrome, 'chromeAgentSession').mockResolvedValue({
    ready: Promise.resolve({ url: 'http://127.0.0.1:12346/mcp' }), update: vi.fn(), call: vi.fn(), close: vi.fn()
  })
  const agents = await import('../src/main/agentChat')
  const opts = { provider: 'codex' as const, model: '', effort: 'high' as const, mode: 'full' as const, cwd: userData, hidden: true, resumeId: 'session-skills' }
  const { uid } = await agents.openAgentWindow(opts)

  for (const text of ['Confira o projeto', 'Crie uma skill']) {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
    let prompt = ''
    child.stdin.on('data', (chunk: Buffer) => { prompt += chunk.toString('utf8') })
    vi.mocked(spawn).mockReturnValueOnce(child as unknown as ChildProcessWithoutNullStreams)
    await agents.sendToAgent(uid, text, opts)
    expect(prompt).toContain('use a Biblioteca de Skills do Ovseer por padrão')
    expect(prompt).toContain('POST http://127.0.0.1:12345/skills: criar')
    expect(prompt).toContain(`<mission_progress>\nVocê pode manter um objeto persistente`)
    expect(prompt).toContain(`http://127.0.0.1:12345/agents/${uid}/progress`)
    expect(prompt).toContain('Comece cada rodada com GET')
    expect(prompt).toContain(`</ovseer_skills>\n\n${text}`)
    child.stdout.write('{"type":"turn.completed"}\n')
    child.emit('close', 0, null)
  }
})

it('preserva a missão após a resposta e ao reabrir a conversa; nova conversa começa sem progresso', async () => {
  const agents = await import('../src/main/agentChat')
  const info = await agents.openAgentWindow({ provider: 'codex', model: '', effort: 'high', mode: 'full', cwd: userData,
    hidden: true, resumeId: 'session-mission' })
  const snap = { ...info, modelId: '', title: 'Estornos', since: Date.now(), lastUser: 'Continue a missão', status: 'live' } as AgentSnapshot
  agents.reportSnapshot(info.uid, snap)
  agents.missionProgressBackend.set('codex', 'session-mission', { label: 'Estornos', completed: 45, total: 100 }, true)
  agents.reportSnapshot(info.uid, { ...snap, status: 'done', missionProgress: undefined })
  expect(agents.agentSnapshots()[0]).toMatchObject({ status: 'done', missionProgress: { completed: 45, total: 100, status: 'active' } })
  agents.shutdownAgents()
  vi.resetModules()
  const reopened = await import('../src/main/agentChat')
  await reopened.restoreOpenAgents()
  const restored = reopened.agentWindowInfos().find((a) => a.sessionId === 'session-mission')!
  expect(restored.uid).not.toBe(info.uid)
  reopened.reportSnapshot(restored.uid, { ...snap, uid: restored.uid, status: 'done' })
  expect(reopened.agentSnapshots().find((a) => a.uid === restored.uid)?.missionProgress).toMatchObject({ completed: 45, status: 'active' })
  await reopened.newChat(restored.uid)
  expect(reopened.agentSnapshots().find((a) => a.uid === restored.uid)?.missionProgress).toBeUndefined()
})
