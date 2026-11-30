/** Registro de observações do deploy. Não executa comandos nem libera travas. */
export interface DeploymentInput {
  id: string;
  sourceId: string;
  revision: number;
  workspaceId: string;
  project: string;
  repository?: string;
  machine: string;
  kind: 'console' | 'script';
  observedAt: string;
  active: boolean;
  steps: { id: string; title: string; phases: string[] }[];
  release: {
    tag: string;
    status: string;
    target?: string;
    commit?: string;
    created_at?: string;
    updated_at?: string;
    failure_phase?: string;
    failure_detail?: string;
    last_attempt?: {
      operation: string; status: string; host: string; user: string; started_at: string;
      finished_at?: string; error?: string; phase?: string;
    } | null;
    phases: Record<string, {
      status: string; started_at?: string; completed_at?: string; failed_at?: string; error?: string;
      result?: Record<string, unknown>;
    }>;
  };
}

export interface DeploymentRecord extends DeploymentInput {
  publisherId: string;
  publisherName: string;
  receivedAt: string;
}

export function validateDeployment(value: unknown): DeploymentInput {
  const v = value as DeploymentInput;
  const text = (s: unknown, max: number) => typeof s === 'string' && s.length > 0 && s.length <= max;
  const optionalText = (s: unknown, max = 10000) => s === undefined || typeof s === 'string' && s.length <= max;
  const date = (s: unknown) => typeof s === 'string' && Number.isFinite(Date.parse(s));
  if (!v || !/^[a-f0-9]{64}$/.test(v.id) || !/^[a-f0-9-]{36}$/i.test(v.sourceId)
    || !Number.isSafeInteger(v.revision) || v.revision < 1 || !text(v.workspaceId, 200)
    || !text(v.project, 200) || !text(v.machine, 200) || !['console', 'script'].includes(v.kind)
    || !date(v.observedAt) || typeof v.active !== 'boolean'
    || !v.release || !text(v.release.tag, 200) || !text(v.release.status, 100)
    || !optionalText(v.repository, 2000)
    || ['target', 'commit', 'created_at', 'updated_at', 'failure_phase', 'failure_detail'].some((key) => !optionalText((v.release as unknown as Record<string, unknown>)[key]))
    || !v.release.phases || typeof v.release.phases !== 'object' || Array.isArray(v.release.phases)
    || !Array.isArray(v.steps) || !v.steps.length || v.steps.length > 100
    || v.steps.some((s) => !s || !text(s.id, 100) || !text(s.title, 200) || !Array.isArray(s.phases) || s.phases.length > 100 || s.phases.some((p) => !text(p, 100)))
    || new Set(v.steps.map((s) => s.id)).size !== v.steps.length
    || Object.keys(v.release.phases).length > 1000
    || Object.values(v.release.phases).some((p) => !p || !text(p.status, 100) || !optionalText(p.error)
      || ['started_at', 'completed_at', 'failed_at'].some((key) => !optionalText((p as unknown as Record<string, unknown>)[key], 100)))
    || (v.release.last_attempt != null && (typeof v.release.last_attempt !== 'object'
      || ['operation', 'status', 'host', 'user', 'started_at', 'finished_at', 'error', 'phase'].some((key) => !optionalText((v.release.last_attempt as unknown as Record<string, unknown>)[key]))))
    || JSON.stringify(v).length > 500_000) {
    throw new Error('Registro de deploy inválido.');
  }
  // Só persiste os campos do contrato; identidade do autor vem da autenticação.
  return {
    id: v.id, sourceId: v.sourceId, revision: v.revision, workspaceId: v.workspaceId,
    project: v.project, repository: v.repository, machine: v.machine, kind: v.kind,
    observedAt: v.observedAt, active: v.active, steps: v.steps, release: v.release,
  };
}
