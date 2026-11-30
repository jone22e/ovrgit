export interface DeploymentLockScope {
  workspaceId: string;
  projectKey: string;
  environment: string;
}

export interface SharedDeploymentLock extends DeploymentLockScope {
  id: string;
  projectName: string;
  publisherId: string;
  publisherName: string;
  sourceId: string;
  machine: string;
  tag: string;
  kind: 'script' | 'console';
  acquiredAt: string;
  heartbeatAt: string;
  /** Sem sinal recente. A reserva continua bloqueando; não expira automaticamente. */
  stale: boolean;
  canRelease?: boolean;
}

export interface DeploymentLockClaim extends DeploymentLockScope {
  id: string;
  token: string;
  sourceId: string;
  projectName: string;
  machine: string;
  tag: string;
  kind: 'script' | 'console';
}

export function validateLockScope(input: unknown): DeploymentLockScope {
  const value = input as DeploymentLockScope;
  if (!value || typeof value.workspaceId !== 'string' || !value.workspaceId || value.workspaceId.length > 200
    || typeof value.projectKey !== 'string' || !/^[a-f0-9]{64}$/.test(value.projectKey)
    || typeof value.environment !== 'string' || !value.environment || value.environment.length > 100) {
    throw new Error('Identificação da trava de deploy inválida.');
  }
  return { workspaceId: value.workspaceId, projectKey: value.projectKey, environment: value.environment };
}

export function validateLockProof(input: unknown) {
  const value = input as DeploymentLockClaim;
  const scope = validateLockScope(value);
  if (!/^[a-f0-9-]{36}$/i.test(value.id) || !/^[a-f0-9-]{36}$/i.test(value.sourceId)
    || typeof value.token !== 'string' || !/^[a-f0-9]{64}$/.test(value.token)) throw new Error('Credencial da reserva inválida.');
  return { ...scope, id: value.id, sourceId: value.sourceId, token: value.token };
}

export function validateLockClaim(input: unknown): DeploymentLockClaim {
  const value = input as DeploymentLockClaim;
  const proof = validateLockProof(value);
  const text = (s: unknown) => typeof s === 'string' && s.length > 0 && s.length <= 200;
  if (!text(value.projectName) || !text(value.machine) || !text(value.tag) || !['script', 'console'].includes(value.kind)) {
    throw new Error('Dados da reserva de deploy inválidos.');
  }
  return { ...proof, projectName: value.projectName, machine: value.machine, tag: value.tag, kind: value.kind };
}
