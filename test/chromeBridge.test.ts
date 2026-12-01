import { afterEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { request } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ChromeBridge } from '../src/main/chromeBridge'

const bridges: ChromeBridge[] = [], clients: Client[] = []
afterEach(async () => {
  await Promise.allSettled(clients.splice(0).map((c) => c.close()))
  await Promise.allSettled(bridges.splice(0).map((b) => b.close()))
})
async function setup() {
  const bridge = new ChromeBridge(); bridges.push(bridge)
  const { connection, port } = await bridge.ready
  const extension = async (route: string, body: object = {}) => {
    const response = await fetch(connection + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    return response.json() as Promise<{ sessions: { id: string; label: string; state: string }[]; commands: { id: string; session: string; name: string; args: object }[] }>
  }
  return { bridge, connection, extension, port }
}

describe('extensão própria do Ovseer — ponte local', () => {
  it('lista ferramentas sem acessar o Chrome e mantém a URL ao reconectar o CLI', async () => {
    const { bridge, extension } = await setup()
    const session = bridge.session('Claude · Compras')
    const { url } = await session.ready
    for (let i = 0; i < 2; i++) {
      const client = new Client({ name: 'agente', version: '1' }); clients.push(client)
      await client.connect(new StreamableHTTPClientTransport(new URL(url)))
      expect((await client.listTools()).tools.map((t) => t.name)).toEqual(expect.arrayContaining(['browser_snapshot', 'browser_file_upload']))
      expect((await extension('/poll', { immediate: true })).sessions).toEqual([])
      await client.close()
    }
  })

  it('entrega o primeiro comando diretamente, com isolamento por conversa e sem confirmação no popup', async () => {
    const { bridge, extension } = await setup()
    const a = bridge.session('Codex · Loja'), b = bridge.session('Claude · Financeiro')
    await extension('/poll', { immediate: true })
    const answer = a.call('browser_tabs', { action: 'list' })
    const { commands, sessions } = await extension('/poll', { immediate: true })
    const info = sessions[0]
    expect(info).toMatchObject({ label: 'Codex · Loja', state: 'approved' })
    expect(commands[0]).toMatchObject({ session: info.id, name: 'browser_tabs', args: { action: 'list' } })
    await extension('/result', { id: commands[0].id, result: [{ tabId: 42 }] })
    expect(await answer).toEqual([{ tabId: 42 }])
    const other = b.call('browser_snapshot', {})
    const next = (await extension('/poll', { immediate: true })).commands[0]
    expect(next.session).not.toBe(info.id)
    await extension('/result', { id: next.id, result: 'Outra conversa' })
    expect(await other).toBe('Outra conversa')
    expect((await a.ready).url).not.toBe((await b.ready).url)
  })

  it('interromper revoga comandos pendentes e impede novas ações até clicar em Retomar', async () => {
    const { bridge, extension } = await setup()
    const session = bridge.session('Codex')
    await expect(session.call('browser_snapshot', {})).rejects.toThrow()
    const { id } = (await extension('/poll', { immediate: true })).sessions[0]
    const pending = expect(session.call('browser_click', { ref: 'e1-3' })).rejects.toThrow('interrompido')
    await extension('/permission', { session: id, approved: false })
    await pending
    await expect(session.call('browser_snapshot', {})).rejects.toThrow('Retomar')
    expect((await extension('/poll', { immediate: true })).commands).toEqual([])
    await extension('/permission', { session: id, approved: true })
    const resumed = session.call('browser_snapshot', {})
    const command = (await extension('/poll', { immediate: true })).commands[0]
    await extension('/result', { id: command.id, result: 'Retomado' })
    expect(await resumed).toBe('Retomado')
    await session.close()
    expect((await extension('/poll', { immediate: true })).sessions).toEqual([])
  })

  it('rejeita páginas web, Host falso, credencial errada e argumentos inválidos', async () => {
    const { bridge, connection, port } = await setup()
    const session = bridge.session('Codex'), { url } = await session.ready
    expect((await fetch(url, { method: 'POST', headers: { Origin: 'https://malicioso.test' } })).status).toBe(403)
    expect((await fetch(connection + '/poll', { method: 'POST', headers: { Origin: 'https://malicioso.test' }, body: '{}' })).status).toBe(403)
    const fakeHost = await new Promise((resolve, reject) => {
      const req = request(url, { method: 'POST', headers: { Host: 'outro.test' } }, (res) => { res.resume(); resolve(res.statusCode) })
      req.on('error', reject); req.end()
    })
    expect(fakeHost).toBe(403)
    expect((await fetch(`http://127.0.0.1:${port}/extension/errado/poll`, { method: 'POST' })).status).toBe(404)
    expect((await fetch(url)).status).toBe(405)
    await expect(session.call('browser_click', {})).rejects.toThrow('Argumentos inválidos')
    await expect(session.call('browser_type', { ref: 'e1-1', text: 12 })).rejects.toThrow('Argumentos inválidos')
  })

  it('transporta capturas como imagem MCP e suporta a API usada pelo Antigravity', async () => {
    const { bridge, extension } = await setup()
    const session = bridge.session('Claude'), { url } = await session.ready
    const client = new Client({ name: 'agente', version: '1' }); clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL(url)))
    expect((await client.callTool({ name: 'browser_snapshot', arguments: {} })).isError).toBe(true)
    const { id } = (await extension('/poll', { immediate: true })).sessions[0]
    const screenshot = client.callTool({ name: 'browser_take_screenshot', arguments: {} })
    let commands: { id: string }[] = []
    // A requisição MCP chega por outro socket; a consulta longa espera o comando.
    while (!commands.length) commands = (await extension('/poll')).commands
    await extension('/result', { id: commands[0].id, result: 'aW1hZ2Vt' })
    expect((await screenshot).content).toEqual([{ type: 'image', mimeType: 'image/png', data: 'aW1hZ2Vt' }])
    expect((await (await fetch(url + '/tools')).json()).tools.length).toBeGreaterThan(10)
    const api = fetch(url + '/call', { method: 'POST', body: JSON.stringify({ name: 'browser_snapshot', arguments: {} }) }).then((r) => r.json())
    commands = []
    while (!commands.length) commands = (await extension('/poll')).commands
    await extension('/result', { id: commands[0].id, result: 'Árvore verificada' })
    expect(await api).toEqual({ result: 'Árvore verificada' })
  })

  it('valida arquivos locais antes do upload e transporta apenas os caminhos', async () => {
    const { bridge, extension } = await setup()
    const session = bridge.session('Codex · Upload')
    await extension('/poll', { immediate: true })
    const folder = mkdtempSync(path.join(tmpdir(), 'ovseer-upload-'))
    const file = path.join(folder, 'versão com espaços.aab')
    try {
      writeFileSync(file, 'conteúdo binário que não deve atravessar a ponte')
      await expect(session.call('browser_file_upload', {})).rejects.toThrow('Argumentos inválidos')
      await expect(session.call('browser_file_upload', { paths: [12] })).rejects.toThrow('Argumentos inválidos')
      await expect(session.call('browser_file_upload', { paths: ['arquivo.aab'] })).rejects.toThrow('absoluto')
      await expect(session.call('browser_file_upload', { paths: [path.join(folder, 'inexistente.aab')] })).rejects.toThrow('não encontrado')
      await expect(session.call('browser_file_upload', { paths: [folder] })).rejects.toThrow('apontar para um arquivo')
      await expect(session.call('browser_file_upload', { paths: [file, path.join(folder, 'inexistente.aab')] })).rejects.toThrow('não encontrado')
      expect((await extension('/poll', { immediate: true })).commands).toEqual([])
      for (const paths of [[file], []]) {
        const result = session.call('browser_file_upload', { paths })
        const command = (await extension('/poll', { immediate: true })).commands[0]
        expect(command).toMatchObject({ name: 'browser_file_upload', args: { paths } })
        expect(JSON.stringify(command)).not.toContain('conteúdo binário')
        await extension('/result', { id: command.id, result: 'Seleção concluída' })
        expect(await result).toBe('Seleção concluída')
      }
    } finally { rmSync(folder, { recursive: true, force: true }) }
  })

  it('cancelar a chamada remove comandos ainda não entregues', async () => {
    const { bridge, extension } = await setup()
    const session = bridge.session('Codex')
    await expect(session.call('browser_snapshot', {})).rejects.toThrow()
    const { id } = (await extension('/poll', { immediate: true })).sessions[0]
    const abort = new AbortController()
    const pending = expect(session.call('browser_snapshot', {}, abort.signal)).rejects.toThrow('Interrompido')
    abort.abort()
    await pending
    expect((await extension('/poll', { immediate: true })).commands).toEqual([])
  })

  it('repassa os cliques avisados pela extensão e ignora posições inválidas', async () => {
    const { bridge, extension } = await setup()
    const clicks: { x: number; y: number }[] = []
    bridge.onClick = (point) => clicks.push(point)
    await extension('/click', { x: 130, y: 190 })
    await extension('/click', { x: 'a', y: 2 })
    await extension('/click', {})
    expect(clicks).toEqual([{ x: 130, y: 190 }])
  })

  it('guarda a versão informada pela extensão, avisa a cada conexão e diz a ela qual versão o app traz', async () => {
    const { bridge, extension } = await setup()
    const versions: (string | null)[] = []
    bridge.onVersion = (version) => versions.push(version)
    // extensão anterior à 1.0.7: não informa a versão
    await extension('/poll', { immediate: true })
    expect(bridge.extensionVersion).toBeNull()
    await extension('/poll', { immediate: true, version: '1.0.7' })
    await extension('/poll', { immediate: true, version: '1.0.7' })
    await extension('/poll', { immediate: true, version: '<script>' })
    expect(versions).toEqual([null, '1.0.7', '1.0.7', null])
    expect(await extension('/poll', { immediate: true })).not.toHaveProperty('version')
    bridge.bundledVersion = '1.0.8'
    expect(await extension('/poll', { immediate: true, version: '1.0.7' })).toMatchObject({ version: '1.0.8' })
  })

  it('avisa a extensão na hora quando uma gravação de tela começa ou termina', async () => {
    const { bridge, extension } = await setup()
    expect(await extension('/poll', { immediate: true })).toMatchObject({ recording: false })
    // a extensão fica esperando comandos; o começo da gravação libera a resposta sem esperar o prazo
    const waiting = extension('/poll')
    await new Promise((resolve) => setTimeout(resolve, 50))
    bridge.setRecording(true)
    expect(await waiting).toMatchObject({ recording: true, commands: [] })
    bridge.setRecording(false)
    expect(await extension('/poll', { immediate: true })).toMatchObject({ recording: false })
  })
})
