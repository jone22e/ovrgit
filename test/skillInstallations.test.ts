import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SharedSkill } from '../src/shared/skills'

const mocks = vi.hoisted(() => ({ installed: vi.fn(), set: vi.fn(), list: vi.fn(), read: vi.fn(), report: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
vi.mock('../src/main/settings', () => ({ getSettings: () => ({ ovseerUrl: 'https://ovseer.test' }) }))
vi.mock('../src/main/agentApi', () => ({ agentApiInfo: () => null }))
vi.mock('../src/main/skillInstaller', () => ({ SkillInstaller: class {
  installed = mocks.installed
  set = mocks.set
} }))
vi.mock('../src/main/ovseer', () => ({ sharedSkills: mocks.list, sharedSkill: mocks.read, recordSkillInstallations: mocks.report }))
const { enableSkill, listSkills } = await import('../src/main/skills')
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
