import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SharedSkill } from '../src/shared/skills'

const mocks = vi.hoisted(() => ({ installed: vi.fn(), set: vi.fn(), list: vi.fn(), read: vi.fn(), report: vi.fn(), update: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
vi.mock('../src/main/settings', () => ({ getSettings: () => ({ ovseerUrl: 'https://ovseer.test' }) }))
vi.mock('../src/main/agentApi', () => ({ agentApiInfo: () => null }))
vi.mock('../src/main/skillInstaller', () => ({ SkillInstaller: class {
  installed = mocks.installed
  set = mocks.set
} }))
vi.mock('../src/main/ovseer', () => ({ sharedSkills: mocks.list, sharedSkill: mocks.read, recordSkillInstallations: mocks.report, updateSharedSkill: mocks.update }))
const { enableSkill, listSkills, syncInstalledSkills, updateSkill } = await import('../src/main/skills')
const skill: SharedSkill = { id: '12345678-1234-4234-8234-123456789012', name: 'revisar-api', description: 'Revisar APIs', instructions: 'Revisar', providers: ['codex'], files: [], authorId: 'a', authorName: 'Autor', version: 2, updatedAt: '2026-12-01T12:00:00Z', installCount: 3 }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.installed.mockReturnValue([])
  mocks.list.mockResolvedValue([skill])
  mocks.read.mockResolvedValue(skill)
  mocks.report.mockResolvedValue({ ok: true })
})

describe('contagem de instalações na biblioteca', () => {
  it('registra somente após uma instalação local bem-sucedida', async () => {
    await enableSkill(skill.id, true)
    expect(mocks.set).toHaveBeenCalledWith(skill, true)
    expect(mocks.report).toHaveBeenCalledWith([skill.id])
    expect(mocks.set.mock.invocationCallOrder[0]).toBeLessThan(mocks.report.mock.invocationCallOrder[0])
    mocks.report.mockClear()
    mocks.set.mockImplementationOnce(() => { throw new Error('Falha ao instalar') })
    await expect(enableSkill(skill.id, true)).rejects.toThrow('Falha ao instalar')
    expect(mocks.report).not.toHaveBeenCalled()
  })
  it('não registra leituras de skills não instaladas nem desativações', async () => {
    const rows = await listSkills()
    expect(rows[0]).toMatchObject({ installCount: 3, enabled: false })
    await enableSkill(skill.id, false)
    expect(mocks.set).toHaveBeenCalledWith(skill, false)
    expect(mocks.report).not.toHaveBeenCalled()
  })
  it('registra instalações anteriores antes de consultar a contagem atualizada', async () => {
    mocks.installed.mockReturnValue([{ ...skill, version: 1 }])
    expect((await listSkills())[0]).toMatchObject({ installCount: 3, enabled: true, installedVersion: 1 })
    expect(mocks.report).toHaveBeenCalledWith([skill.id])
    expect(mocks.report.mock.invocationCallOrder[0]).toBeLessThan(mocks.list.mock.invocationCallOrder[0])
  })
  it('preserva instalação e catálogo se o registro falhar, e tenta novamente na próxima consulta', async () => {
    mocks.report.mockRejectedValue(new Error('Servidor antigo ou offline'))
    await expect(enableSkill(skill.id, true)).resolves.toBeUndefined()
    mocks.installed.mockReturnValue([skill])
    mocks.list.mockResolvedValue([{ ...skill, installCount: undefined }])
    expect((await listSkills())[0]).toMatchObject({ enabled: true, installCount: undefined })
    mocks.report.mockResolvedValue({ ok: true })
    mocks.list.mockResolvedValue([skill])
    expect((await listSkills())[0].installCount).toBe(3)
    expect(mocks.report).toHaveBeenCalledTimes(3)
  })
})

describe('atualização automática das skills instaladas', () => {
  const other: SharedSkill = { ...skill, id: '22345678-1234-4234-8234-123456789012', name: 'escrever-testes', version: 5 }

  it('instala a versão nova de cada skill instalada que mudou na biblioteca, e só delas', async () => {
    // instaladas: uma atrasada e uma em dia; no catálogo há ainda uma terceira, que este usuário não instalou
    mocks.installed.mockReturnValue([{ ...skill, version: 1 }, other])
    mocks.list.mockResolvedValue([skill, other, { ...skill, id: '32345678-1234-4234-8234-123456789012', name: 'nao-instalada', version: 9 }])
    expect(await syncInstalledSkills()).toEqual(['revisar-api'])
    expect(mocks.read).toHaveBeenCalledTimes(1)
    expect(mocks.read).toHaveBeenCalledWith(skill.id)
    expect(mocks.set).toHaveBeenCalledTimes(1)
    expect(mocks.set).toHaveBeenCalledWith(skill, true)
  })

  it('não consulta a biblioteca sem skills instaladas e não mexe nas que estão em dia', async () => {
    expect(await syncInstalledSkills()).toEqual([])
    expect(mocks.list).not.toHaveBeenCalled()
    mocks.installed.mockReturnValue([skill])
    expect(await syncInstalledSkills()).toEqual([])
    expect(mocks.set).not.toHaveBeenCalled()
  })

  it('uma skill que falha não impede as outras, e uma removida da biblioteca continua instalada', async () => {
    const removed: SharedSkill = { ...skill, id: '42345678-1234-4234-8234-123456789012', name: 'removida', version: 1 }
    mocks.installed.mockReturnValue([{ ...skill, version: 1 }, { ...other, version: 4 }, removed])
    mocks.list.mockResolvedValue([skill, other])
    mocks.read.mockRejectedValueOnce(new Error('Falha de rede')).mockResolvedValueOnce(other)
    expect(await syncInstalledSkills()).toEqual(['escrever-testes'])
    expect(mocks.set).toHaveBeenCalledTimes(1)
    expect(mocks.set).toHaveBeenCalledWith(other, true)
  })

  it('consultar a biblioteca já deixa as instaladas em dia, sem buscar o catálogo duas vezes', async () => {
    mocks.installed.mockReturnValue([{ ...skill, version: 1 }])
    await listSkills()
    expect(mocks.set).toHaveBeenCalledWith(skill, true)
    expect(mocks.list).toHaveBeenCalledTimes(1)
    // a biblioteca fora do ar não derruba a consulta por causa da atualização
    mocks.read.mockRejectedValue(new Error('Falha de rede'))
    await expect(listSkills()).resolves.toHaveLength(1)
  })

  it('o autor que edita uma skill instalada aqui já fica com a versão nova; sem instalação, nada é escrito', async () => {
    const edited = { ...skill, version: 3, instructions: 'Revisar com mais cuidado' }
    mocks.update.mockResolvedValue(edited)
    const input = { name: skill.name, description: skill.description, instructions: edited.instructions, providers: skill.providers, files: [] }
    expect(await updateSkill(skill.id, input, 2)).toEqual(edited)
    expect(mocks.set).not.toHaveBeenCalled()
    mocks.installed.mockReturnValue([skill])
    await updateSkill(skill.id, input, 2)
    expect(mocks.set).toHaveBeenCalledWith(edited, true)
  })
})
