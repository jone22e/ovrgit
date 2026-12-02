import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { listAgents, startAgentWatch, stopAgentWatch } from '../src/main/agentWatch'

let root: string | undefined
afterEach(() => {
  stopAgentWatch()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  if (root) rmSync(root, { recursive: true, force: true })
  root = undefined
})

const line = (payload: object) => JSON.stringify(payload) + '\n'
function setup() {
  vi.useFakeTimers()
  root = mkdtempSync(path.join(os.tmpdir(), 'ovseer-codex-children-'))
  vi.stubEnv('OVSEER_CODEX_DIR', root)
  vi.stubEnv('OVSEER_CLAUDE_DIR', path.join(root, 'no-claude'))
  const now = new Date()
  const dir = path.join(root, String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0'))
  mkdirSync(dir, { recursive: true })
  function session(id: string, parentId?: string, name = id) {
    const file = path.join(dir, `${id}.jsonl`)
    writeFileSync(file,
      line({ type: 'session_meta', payload: { id, cwd: '/repo', source: parentId ? { subagent: { thread_spawn: { parent_thread_id: parentId, agent_path: `/root/${name}`, depth: 1 } } } : 'exec' } }) +
      // O fork grava a identificação e os turnos herdados do pai depois da identidade do filho.
      (parentId ? line({ type: 'session_meta', payload: { id: parentId, cwd: '/repo', source: 'exec' } }) + line({ type: 'event_msg', payload: { type: 'task_complete', last_agent_message: 'Resposta anterior do pai' } }) : '') +
      line({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text: 'Mesmo pedido herdado do principal' }] } }) +
      line({ type: 'event_msg', payload: { type: 'task_started' } })
    )
    return file
  }
  const onSubagent = vi.fn(), onFinished = vi.fn()
  return { session, onSubagent, onFinished }
}

describe('subagentes nos registros atuais do Codex', () => {
  it('identifica filhos pelo vínculo nativo, sem confundir sessões com a mesma pasta e pedido', () => {
    const { session, onSubagent, onFinished } = setup()
    session('root')
    session('users', 'root', 'saas_users_api')
    session('theme', 'root', 'theme_toggle')
    session('unrelated')
    startAgentWatch({ onUpdate: () => {}, onFinished, onSubagent, isOwn: (id) => id === 'root' })
    expect(onSubagent).toHaveBeenCalledTimes(2)
    expect(onSubagent).toHaveBeenCalledWith('root', expect.objectContaining({ id: 'codex:users', nativeId: 'users', name: 'saas_users_api', status: 'live' }))
    expect(onSubagent).toHaveBeenCalledWith('root', expect.objectContaining({ id: 'codex:theme', name: 'theme_toggle', status: 'live' }))
    expect(listAgents().map((s) => s.id)).toEqual(['root'])
    expect(onFinished).not.toHaveBeenCalled()
  })

  it('mantém o neto sob o filho correto e evita ciclos e conversas de outro agente', () => {
    const { session, onSubagent, onFinished } = setup()
    session('root')
    session('a-grandchild', 'z-child')
    session('z-child', 'root')
    session('outside', 'other-root')
    session('cycle-a', 'cycle-b')
    session('cycle-b', 'cycle-a')
    startAgentWatch({ onUpdate: () => {}, onFinished, onSubagent, isOwn: (id) => id === 'root' })
    expect(onSubagent).toHaveBeenCalledTimes(2)
    expect(onSubagent).toHaveBeenCalledWith('root', expect.objectContaining({ id: 'codex:a-grandchild', parentId: 'codex:z-child' }))
  })

  it('acompanha conclusão e interrupção sem repetir atualizações nem avisar como tarefa do principal', async () => {
    const { session, onSubagent, onFinished } = setup()
    session('root')
    const child = session('child', 'root')
    startAgentWatch({ onUpdate: () => {}, onFinished, onSubagent })
    expect(listAgents().map((s) => s.id)).toEqual(['root'])
    onSubagent.mockClear()
    await vi.advanceTimersByTimeAsync(5000)
    expect(onSubagent).not.toHaveBeenCalled()
    appendFileSync(child, line({ type: 'event_msg', payload: { type: 'task_complete', last_agent_message: 'API concluída' } }))
    await vi.advanceTimersByTimeAsync(5000)
    expect(onSubagent).toHaveBeenCalledExactlyOnceWith('root', expect.objectContaining({ id: 'codex:child', status: 'done', result: 'API concluída' }))
    expect(onFinished).not.toHaveBeenCalled()
    onSubagent.mockClear()
    appendFileSync(child,
      line({ type: 'event_msg', payload: { type: 'task_started' } }) +
      line({ type: 'event_msg', payload: { type: 'turn_aborted' } })
    )
    await vi.advanceTimersByTimeAsync(5000)
    expect(onSubagent).toHaveBeenCalledExactlyOnceWith('root', expect.objectContaining({ status: 'stopped', result: undefined }))
  })

  it('acompanha só o histórico do filho, incluindo pedidos e ferramentas registradas na sessão', async () => {
    const { session, onSubagent } = setup()
    session('root')
    const child = session('child', 'root')
    appendFileSync(child,
      line({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Mensagem antiga do principal' }] } }) +
      line({ type: 'event_msg', payload: { type: 'item_completed', thread_id: 'root' } }) +
      line({ type: 'response_item', payload: {
        type: 'agent_message', author: '/root', recipient: '/root/child', content: [
          { type: 'input_text', text: 'Message Type: request\nTask name: /root\nSender: /root\nPayload:\nVerifique o projeto' },
          { type: 'encrypted_content', encrypted_content: 'conteúdo não exibido' }
        ]
      } }) +
      line({ type: 'response_item', payload: { type: 'function_call', call_id: 'check', name: 'exec_command', arguments: '{"cmd":"npm test"}' } }))
    startAgentWatch({ onUpdate: () => {}, onFinished: () => {}, onSubagent })
    expect(onSubagent).toHaveBeenCalledExactlyOnceWith('root', expect.objectContaining({
      status: 'live', activity: 'exec_command',
      blocks: [
        { kind: 'request', text: 'Verifique o projeto' },
        expect.objectContaining({ kind: 'tool', id: 'check', detail: '{"cmd":"npm test"}' })
      ]
    }))
    onSubagent.mockClear()
    appendFileSync(child,
      line({ type: 'response_item', payload: { type: 'function_call_output', call_id: 'check', output: [{ type: 'input_text', text: 'Testes passaram' }] } }) +
      line({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Projeto verificado' }] } }) +
      line({ type: 'event_msg', payload: { type: 'task_complete', last_agent_message: 'Projeto verificado' } }))
    await vi.advanceTimersByTimeAsync(5000)
    expect(onSubagent).toHaveBeenCalledExactlyOnceWith('root', expect.objectContaining({
      status: 'done', result: 'Projeto verificado',
      blocks: [
        { kind: 'request', text: 'Verifique o projeto' },
        expect.objectContaining({ kind: 'tool', id: 'check', output: 'Testes passaram' }),
        { kind: 'text', text: 'Projeto verificado' }
      ]
    }))
  })
})
