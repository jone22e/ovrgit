import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import type { DeployManifest } from '../shared/deploy'

/** Transportes SSH/HTTPS do mesmo origin produzem a mesma identidade, sem credenciais nem pasta local. */
export function canonicalDeploymentRepository(remote: string): string {
  const scp = remote.match(/^(?:[^/@:]+@)?([^/:]+):(.+)$/)
  let host: string, pathname: string
  if (!remote.includes('://') && scp) {
    host = scp[1].toLowerCase(); pathname = scp[2]
  } else {
    let url: URL
    try { url = new URL(remote) } catch { throw new Error('O origin precisa ser uma URL de repositório compartilhada ou declare lock.project no .ovseer/deploy.json.') }
    if (!['https:', 'http:', 'ssh:', 'git:'].includes(url.protocol)) throw new Error('Origin local não identifica o mesmo projeto entre computadores. Declare lock.project no .ovseer/deploy.json.')
    const defaultPort = url.protocol === 'ssh:' ? '22' : url.protocol === 'git:' ? '9418' : url.protocol === 'https:' ? '443' : '80'
    host = url.hostname.toLowerCase() + (url.port && url.port !== defaultPort ? `:${url.port}` : '')
    pathname = url.pathname
  }
  pathname = pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '')
  if (!host || !pathname || /^[a-z]$/i.test(host)) throw new Error('Declare uma identificação compartilhada em lock.project no .ovseer/deploy.json.')
  return `${host}/${pathname}`
}

export async function deploymentIdentity(root: string, manifest: DeployManifest): Promise<{ projectKey: string; environment: string }> {
  const project = manifest.lock?.project
  const identity = project ? `explicit:${project}` : `git:${canonicalDeploymentRepository(await new Promise<string>((resolve, reject) => {
    execFile('git', ['remote', 'get-url', 'origin'], { cwd: root, timeout: 8000, windowsHide: true }, (error, output) => {
      if (error) reject(new Error('Não há origin disponível. Configure lock.project no .ovseer/deploy.json para identificar o projeto entre computadores.'))
      else resolve(output.trim())
    })
  }))}`
  return { projectKey: createHash('sha256').update(identity).digest('hex'), environment: manifest.lock?.environment ?? 'default' }
}
