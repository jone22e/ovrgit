import { describe, expect, it } from 'vitest'
import { canonicalDeploymentRepository, deploymentIdentity } from '../src/main/deploymentIdentity'
import { parseDeployManifest } from '../src/shared/deploy'

describe('identificação compartilhada do projeto', () => {
  it('normaliza transportes do origin sem usar caminho local ou credenciais', () => {
    expect(canonicalDeploymentRepository('git@github.com:team/project.git')).toBe('github.com/team/project')
    expect(canonicalDeploymentRepository('https://user:secret@github.com/team/project.git?token=private')).toBe('github.com/team/project')
    expect(canonicalDeploymentRepository('ssh://git@github.com:22/team/project.git')).toBe('github.com/team/project')
    expect(canonicalDeploymentRepository('ssh://git@host:2222/team/project.git')).toBe('host:2222/team/project')
    expect(() => canonicalDeploymentRepository('/Users/me/project')).toThrow()
    expect(() => canonicalDeploymentRepository('file:///Users/me/project')).toThrow()
  })
  it('permite identidade e ambiente explicitamente declarados, sem origin', async () => {
    const manifest = parseDeployManifest(JSON.stringify({ ovseer: 'deploy', version: 1, kind: 'script', command: 'make deploy', steps: [{ id: 'run', title: 'Executar' }], lock: { project: 'shared-project', environment: 'staging' } }))
    const a = await deploymentIdentity('/computer-a/project', manifest)
    const b = await deploymentIdentity('/computer-b/other-name', manifest)
    expect(a).toEqual(b)
    expect(a.environment).toBe('staging')
    expect(a.projectKey).toMatch(/^[a-f0-9]{64}$/)
  })
})
