import { readFileSync } from 'node:fs'
import { compile, computed, createSSRApp, ref } from 'vue'
import { parse } from '@vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it } from 'vitest'
import {
  buildDeploySteps, deployImageRows, isLiveRelease, isSuccessfulRelease, parseDeployManifest, preserveDeployHistory, releaseFailure, releaseStatusLabel,
  type DeployPlanResult, type DeploySnapshot
} from '../src/shared/deploy'
import { setupInterfaceLanguage } from '../src/renderer/src/i18n'

// Renderiza o template real do dropdown, sem abrir navegador nem consultar um console de deploy.
const source = readFileSync(new URL('../src/renderer/src/components/DeployMenu.vue', import.meta.url), 'utf8')
const render = compile(parse(source).descriptor.template!.content)
const manifest = parseDeployManifest(JSON.stringify({ ovseer: 'deploy', version: 1, kind: 'console', start: 'make deploy-console', port: 3098 }))
const empty = (console: DeploySnapshot['console']): DeploySnapshot => ({
  console, origin: '', operation: null, releases: [], current: null, expectedTests: 0, lockSupported: true
})

function menu() {
  const snap = ref<DeploySnapshot | null>(null)
  const current = computed(() => snap.value?.current ?? null)
  const steps = computed(() => buildDeploySteps(manifest, current.value))
  const stepsOpen = ref(false)
  const planning = ref(false)
  const busy = ref('')
  const confirmCancel = ref(false)
  const plan = ref<DeployPlanResult | null>(null)
  const codeOk = ref(false)
  const remoteResult = ref('')
  const failureDismissed = ref(false)
  const failure = computed(() => releaseFailure(current.value, steps.value))
  const bindings = {
    snap, current, manifest, consoleState: computed(() => snap.value?.console ?? 'loading'), steps, stepsOpen,
    imageRows: computed(() => deployImageRows(current.value?.phases.publish_images)), formatMB: (bytes: number) => String(bytes / 1e6),
    operation: computed(() => snap.value?.operation ?? null),
    runningStep: computed(() => steps.value.find((s) => s.status === 'running')),
    open: true, menuLeft: 16, triggerState: { label: 'Deploy', tone: 'neutral' }, manifestError: '', activeDeploy: null,
    lockedWithoutOperation: false, remoteResult, remoteSucceeded: false, lockSupported: true, lockError: '', lockLoading: false, lock: null,
    planning, plan, busy, planDetailsOpen: false, targets: [], target: '', typesenseFirst: false,
    totp: true, authenticated: false, authCode: '', codeOk, buildLine: () => 'backend e frontend',
    historyOpen: false, isScript: false, expanded: null, confirmCancel, confirmResume: false,
    attemptRejected: false, failure, failureDismissed, failed: computed(() => current.value?.status === 'failed' && !snap.value?.operation),
    failureTitle: computed(() => failure.value?.summary),
    elapsed: '04:48', snapshotAge: ' · dados de 2 min atrás', finishedAt: computed(() => current.value?.phases?.conclusion?.completed_at ? '15:33' : ''),
    failedTests: computed(() => current.value?.phases?.tests?.result?.failed ?? null),
    isLiveRelease, isSuccessfulRelease, releaseStatusLabel,
    stepTime: () => '', targetTitle: (id: string) => id,
    toggle: () => {}, closeMenu: () => {}, startConsole: () => {}, startPlanning: () => {}, stopPlanning: () => {}, runDeploy: () => {}, refresh: () => {}, cancelDeploy: () => {}, copyError: () => {}, clearError: () => {}
  }
  const html = async () => {
    const app = createSSRApp({ setup: () => bindings, render })
    await setupInterfaceLanguage(app)
    const stub = { render: () => null }
    app.component('Icon', stub)
    app.component('DeployActivity', stub)
    app.config.warnHandler = (message) => { throw new Error(message) }
    return renderToString(app)
  }
  return { snap, html, stepsOpen, planning, busy, plan, confirmCancel, codeOk, remoteResult, failureDismissed }
}

describe('etapas no dropdown de deploy', () => {
  it('mantém aprovação crítica como resultado parcial sem concluir Workers, Validação e Conclusão', async () => {
    const { snap, html, stepsOpen } = menu()
    snap.value = { ...empty('ready'), current: { tag: 'v1', status: 'critical_passed', phases: {
      workers_hybrid: { status: 'completed' }, workers_strict: { status: 'skipped' },
      validation: { status: 'completed' }, conclusion: { status: 'completed' }
    } } }
    stepsOpen.value = true
    const rendered = await html()
    expect(rendered).toContain('Conclusão dos workers pendente')
    expect(rendered).toContain('a conclusão de todos os workers ainda não foi confirmada')
    expect(rendered).not.toContain('success-icon')
    expect(isSuccessfulRelease(snap.value.current)).toBe(false)
    const steps = buildDeploySteps(manifest, snap.value.current)
    expect(steps.filter((step) => ['workers', 'validation', 'conclusion'].includes(step.id)).map((step) => step.status)).toEqual(['pending', 'pending', 'pending'])
  })
  it('acompanha a confirmação de todos os workers e preserva releases completas anteriores à nova fase', () => {
    const release = { tag: 'v1', status: 'running', phases: {
      workers_hybrid: { status: 'completed' }, workers_strict: { status: 'skipped' }, workers_completion: { status: 'running' }
    } }
    const step = buildDeploySteps(manifest, release).find((entry) => entry.id === 'workers')
    expect(step).toMatchObject({ status: 'running', detail: 'Aguardando a atualização de todos os workers.' })
    const legacy = { tag: 'old', status: 'completed', phases: {
      workers_hybrid: { status: 'completed' }, workers_strict: { status: 'skipped' }
    } }
    expect(buildDeploySteps(manifest, legacy).find((entry) => entry.id === 'workers')?.status).toBe('completed')
    expect(isSuccessfulRelease(legacy)).toBe(true)
  })
  it.each([null, 'starting', 'stopped', 'error'] as const)('mostra as etapas mesmo ao abrir com console %s', async (console) => {
    const { snap, html, stepsOpen } = menu()
    snap.value = console ? empty(console) : null
    const compact = await html()
    expect(compact).toContain('Ver etapas')
    expect(compact).not.toContain('<ol class="steps">')
    stepsOpen.value = true
    const result = await html()
    const list = result.match(/<ol class="steps">([\s\S]*?)<\/ol>/)?.[1]
    expect(list).toBeDefined()
    for (const step of manifest.steps) expect(list).toContain(step.title)
    expect(result).not.toContain('Novo deploy</button>')
    expect(result).not.toContain('Nenhuma release registrada')
  })

  it('mantém as etapas durante a troca de fase, indisponibilidade e recuperação', async () => {
    const { snap, html, stepsOpen } = menu()
    stepsOpen.value = true
    snap.value = { ...empty('ready'), current: { tag: 'v1', status: 'running', phases: { plan: { status: 'running' } } } }
    expect(await html()).toMatch(/class="running"[\s\S]*?class="title ellipsis">Plano/)
    snap.value = preserveDeployHistory(snap.value, empty('starting'))
    const waiting = await html()
    expect(waiting).toContain('Console sem resposta')
    expect(waiting).toContain('<ol class="steps">')
    snap.value = { ...empty('ready'), current: { tag: 'v1', status: 'running', phases: { plan: { status: 'completed' }, tests: { status: 'running' } } } }
    const updated = await html()
    expect(updated).toMatch(/class="completed"[\s\S]*?class="title ellipsis">Plano/)
    expect(updated).toMatch(/class="running"[\s\S]*?class="title ellipsis">Testes/)
    expect(updated).not.toContain('Console sem resposta')
  })

  it('mostra como cancelar a preparação e só oferece aprovação quando o plano está pronto', async () => {
    const { snap, html, planning, busy, plan } = menu()
    snap.value = empty('ready')
    planning.value = true
    busy.value = 'plan'
    const preparing = await html()
    expect(preparing).toContain('Preparando o plano')
    expect(preparing).toContain('Cancelar</button>')
    expect(preparing).not.toContain('Aprovar</button>')
    busy.value = ''
    plan.value = { plan_id: 'p1', plan: { tag: 'v1', commit: '12345678', previous_tag: '', order: 'Sistemas' } }
    const approval = await html()
    expect(approval).toContain('Typesense primeiro')
    expect(approval).toContain('placeholder="Código 2FA"')
    expect(approval).toMatch(/class="approve-btn" disabled[^>]*>Aprovar<\/button>/)
    expect(approval).toContain('Descartar</button>')
    expect(approval).not.toContain('Commit')
  })

  it('mantém o plano em primeiro plano quando o console para de responder', async () => {
    const { snap, html, planning, busy, plan, codeOk, remoteResult } = menu()
    snap.value = preserveDeployHistory({ ...empty('ready'), current: { tag: 'v1', status: 'critical_passed', phases: {} } }, empty('starting'))
    remoteResult.value = 'Gate crítico aprovado em outro computador'
    planning.value = true
    busy.value = 'plan'

    const waiting = await html()
    expect(waiting).toContain('Preparando o plano')
    expect(waiting).toContain('Cancelar</button>')
    expect(waiting).toContain('Console sem resposta')
    expect(waiting).not.toContain('Gate crítico aprovado')
    expect(waiting).not.toContain('Novo deploy</button>')

    busy.value = ''
    codeOk.value = true
    plan.value = { plan_id: 'p2', plan: { tag: 'v2', commit: '12345678', previous_tag: 'v1', order: 'Sistemas' } }
    expect(await html()).toMatch(/class="approve-btn" disabled[^>]*>Aprovar<\/button>/)
    snap.value = { ...snap.value, console: 'ready' }
    expect(await html()).toMatch(/class="approve-btn" aria-label="Aprovar e iniciar o deploy v2">Aprovar<\/button>/)
  })

  it('resume o deploy ativo, a falha e a última conclusão com o console indisponível', async () => {
    const { snap, html, confirmCancel } = menu()
    const operation = { operation_id: 'op', name: 'run', started_at: '', release_tag: 'v1', cancellable: true }
    snap.value = { ...empty('ready'), operation, current: { tag: 'v1', status: 'running', phases: { publish_images: { status: 'running' } } } }
    const running = await html()
    expect(running).toContain('Imagens</h3>')
    expect(running).toContain('Etapa 5 de 10')
    expect(running).toContain('04:48')
    expect(running).toContain('Interromper…')
    expect(running).not.toContain('Confirmar interrupção')
    confirmCancel.value = true
    expect(await html()).toContain('Confirmar interrupção')

    snap.value = { ...empty('ready'), current: {
      tag: 'v1', status: 'failed', failure_detail: '\x1b[90m(0.054458ms)\x1b[39m\nDetalhes da fase',
      phases: { publish_release_tag: { status: 'failed', error: 'main local diverge de origin/main' } }
    } }
    const failed = await html()
    expect(failed).toContain('<h3 class="heading err">main local diverge de origin/main</h3>')
    expect(failed).toContain('Detalhes da fase')
    expect(failed).not.toContain('[90m')
    expect(failed).toContain('Parou em Tag da release.')
    expect(failed).toContain('Copiar erro')
    expect(failed).toContain('aria-label="Limpar erro"')
    expect(failed).not.toContain('<ol class="steps">')
    expect(failed).toContain('Planejar novamente</button>')
    expect(failed).toContain('Retomar</button>')

    snap.value = preserveDeployHistory({ ...empty('ready'), current: { tag: 'v1', status: 'completed', phases: {
      tests: { status: 'completed', result: { failed: 0 } }, conclusion: { status: 'completed', completed_at: '2026-12-01T18:33:00Z' }
    } } }, empty('starting'))
    const done = await html()
    expect(done).not.toContain('Copiar erro')
    expect(done).not.toContain('aria-label="Limpar erro"')
    expect(done).toContain('Concluído em 15:33')
    expect(done).toContain('0 falhas nos testes')
    expect(done).toContain('Console sem resposta · dados de 2 min atrás')
    expect(done).toContain('Tentar agora</button>')
    expect(done).not.toContain('Novo deploy</button>')
  })

  it('oculta o aviso dispensado e mantém as etapas e o histórico acessíveis', async () => {
    const { snap, html, failureDismissed, stepsOpen } = menu()
    snap.value = { ...empty('ready'), current: { tag: 'v1', status: 'failed', failure_detail: 'Detalhes do erro antigo', phases: {
      publish_release_tag: { status: 'failed', error: 'main local diverge de origin/main' }
    } } }
    failureDismissed.value = true
    const cleared = await html()
    expect(cleared).not.toContain('Detalhes do erro antigo')
    expect(cleared).not.toContain('class="summary"')
    expect(cleared).not.toContain('class="progress"')
    expect(cleared).not.toContain('aria-label="Limpar erro"')
    expect(cleared).toContain('Novo deploy</button>')
    expect(cleared).toContain('Retomar</button>')
    expect(cleared).toContain('Ver etapas')
    expect(cleared).toContain('Releases anteriores')
    stepsOpen.value = true
    expect(await html()).toContain('<ol class="steps">')
  })

  it('exibe build, upload e velocidade confirmada sem abrir a lista de etapas', async () => {
    const { snap, html } = menu()
    snap.value = { ...empty('ready'), current: { tag: 'v1', status: 'running', phases: {
      publish_images: { status: 'running', image_progress: {
        backend: { stage: 'uploading', uploaded_bytes: 7_000_000, total_bytes: 20_000_000, bytes_per_second: 3_000_000 },
        frontend: { stage: 'reused' }
      } }
    } } }
    const rendered = await html()
    expect(rendered).toContain('Build da imagem')
    expect(rendered).toContain('Upload da imagem')
    expect(rendered.replace(/<!--.*?-->/g, '')).toContain('35% · 7 / 20 MB · 3 MB/s')
    expect(rendered).toContain('aria-valuenow="35"')
    expect(rendered).toContain('Imagem reutilizada')
    expect(rendered).not.toContain('<ol class="steps">')
  })

  it.each([
    ['caching', 'Enviando cache do build', 'O cache acelera os próximos builds.'],
    ['publishing', 'Finalizando a publicação', 'Registrando a imagem enviada']
  ] as const)('explica %s sem mostrar como progresso atual os 100%% do envio anterior', async (stage, title, description) => {
    const { snap, html } = menu()
    snap.value = { ...empty('ready'), current: { tag: 'v1', status: 'running', phases: {
      publish_images: { status: 'running', image_progress: {
        backend: { stage, uploaded_bytes: 20_000_000, total_bytes: 20_000_000 }
      } }
    } } }
    const rendered = await html()
    expect(rendered).toContain(title)
    expect(rendered).toContain(description)
    expect(rendered).toContain('aria-busy="true"')
    expect(rendered).toContain('Aguardando início')
    expect(rendered).not.toContain('100%')
    expect(rendered).not.toContain('role="progressbar"')
    expect(deployImageRows(snap.value.current?.phases.publish_images)[0].uploadLabel).toBe('Concluído')
  })

  it('informa publicação interrompida no cache mantendo o envio da imagem como concluído', () => {
    const [row] = deployImageRows({ status: 'failed', image_progress: { backend: { stage: 'caching', total_bytes: 20, uploaded_bytes: 20 } } })
    expect(row).toMatchObject({ active: false, activity: 'Publicação interrompida', buildLabel: 'Concluído', uploadLabel: 'Concluído', percent: null })
  })
})
