import type { SimulatorCatalog, SimulatorDebugProject, SimulatorDebugProgress, SimulatorEnvironmentReport, SimulatorFrame, SimulatorInput, SimulatorPlatform } from './simulator'
import type { ChecklistItem } from './checklist'
import type { NarrationLanguage, NarrationVoice, RecordingExportOptions, RecordingFinished, RecordingSession, RecordingSources, RecordingStartOptions, RecordingState } from './recording'
import type { ArchState, DesignAction, DesignWindowState } from './architect'
import type { InterfaceLanguage, InterfaceLanguagePreference } from './interfaceLanguage'
export type ChangeKind = 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'conflict' | 'typechange'

export interface ChromeExtensionSetup {
  folder: string
  version: string
  revision: string
  needsGuide: boolean
  connected: boolean
  /** Versão da extensão carregada no Chrome; null sem conexão ou quando ela é anterior à 1.0.7 (não informava) */
  loadedVersion: string | null
  /** Conectada, mas mais antiga que a deste app: falta recarregá-la em chrome://extensions */
  outdated: boolean
}

export interface FileChange {
  path: string
  /** Caminho anterior quando o arquivo foi renomeado */
  origPath?: string
  kind: ChangeKind
  staged: boolean
  unstaged: boolean
  /** Linhas adicionadas e removidas em relação à última versão (ausente em binários) */
  stats?: { add: number; del: number }
}

export type RepoOperation = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | null

/** Resumo de um projeto para a lista de projetos */
export interface ProjectOverview {
  root: string
  ok: boolean
  branch: string | null
  changes: number
  ahead: number
  behind: number
  published: boolean
  unpublished: number
  operation: boolean
  conflicts: number
}

export interface RepoStatus {
  root: string
  name: string
  branch: string | null
  detached: boolean
  upstream: string | null
  ahead: number
  behind: number
  hasRemote: boolean
  hasCommits: boolean
  /** A branch existe no remoto (upstream configurado e presente) */
  published: boolean
  /** Commits que ainda não estão em nenhum remoto (útil antes de publicar) */
  unpublished: number
  /** Operação interrompida (normalmente por conflito) */
  operation: RepoOperation
  conflicts: number
  files: FileChange[]
}

export interface CommitInfo {
  hash: string
  short: string
  author: string
  date: string
  subject: string
  /** Ainda não enviado para o servidor (dá para desfazer/editar com segurança) */
  local?: boolean
  /** Versão de junção (merge): juntou outra linha de trabalho */
  merge?: boolean
}

/** Linha de trabalho (branch) */
export interface BranchInfo {
  name: string
  /** local: existe no computador; remote: só no servidor */
  where: 'local' | 'remote'
  current: boolean
  published: boolean
  ahead: number
  behind: number
  date: string
  subject: string
  /** cópia de segurança automática (backup/auto-…) */
  backup: boolean
}

export interface CleanupCandidate {
  name: string
  reason: 'backup' | 'merged'
  date: string
  /** vem marcada por padrão (incorporada, ou backup com mais de 7 dias) */
  suggested: boolean
}

export interface PullRequestInfo {
  number: number
  url: string
  title: string
  state: 'open' | 'draft' | 'merged' | 'closed'
  base: string
  /** verificações automáticas (CI) */
  checks: 'none' | 'pending' | 'passing' | 'failing'
  review: 'pending' | 'approved' | 'changes'
  conflicts: boolean
}

/** Ponto de atenção encontrado antes de salvar (checagem local ou revisão da IA) */
export interface CheckFinding {
  file: string
  line?: number
  severity: 'high' | 'medium' | 'low'
  message: string
}

/** Repositório do GitHub para clonar */
export interface RemoteRepo {
  name: string
  description: string | null
  private: boolean
  updatedAt: string
  httpsUrl: string
  sshUrl: string
}

/** Tarefa de um agente externo (Codex do app do ChatGPT) acompanhada pelos registros locais */
export interface AgentSession {
  id: string
  source: 'codex' | 'claude'
  title: string
  cwd: string
  branch: string | null
  running: boolean
  /** "trabalhando" sem movimento há muito tempo: provavelmente fechado no meio */
  stale: boolean
  startedAt: number
  completedAt: number | null
  durationMs: number | null
  lastMessage: string | null
  updatedAt: number
  /** Primeiro pedido do usuário (limpo), usado para achar o código da tarefa (ex.: ROAD-21) */
  request?: string
  /** Codex: janela de contexto, do último `token_count` do arquivo de sessão */
  context?: AgentContext
}

/** Alterações guardadas (stash): Lixeira do app, guardadas antes de baixar, etc. */
export interface SavedChanges {
  ref: string
  kind: 'trash' | 'pull' | 'other'
  label: string
  date: string
  files: string[]
}

export type CommitType = 'feat' | 'fix' | 'refactor' | 'test' | 'chore' | 'docs' | 'style' | 'perf'

export interface ChangeGroup {
  id: string
  title: string
  type: CommitType
  summary: string
  bullets: string[]
  commit: string
  files: string[]
  /** Chave da tarefa do Ovseer a que a IA ligou este grupo (ex.: ROAD-20) */
  task?: string | null
}

/** Tarefa em andamento enviada à IA para agrupar as alterações por tarefa */
export interface TaskHint {
  key: string
  title: string
  status: string
}

export interface Analysis {
  groups: ChangeGroup[]
  commit: string
  branch: string
  source: 'ai' | 'heuristic'
  /** Nome do provedor que gerou a análise (Claude, Codex, Ollama) */
  provider?: string
  warning?: string
}

export type AiProvider = 'claude' | 'codex' | 'agy' | 'ollama' | 'none'

/** Conexão SSH salva. Senhas nunca são guardadas: se pedir, digita-se no terminal. */
export interface SshConnection {
  id: string
  name: string
  host: string
  user: string
  port: number
  /** Chave privada (opcional); sem ela vale o ~/.ssh/config e o agente */
  identityFile?: string | null
  /** Pasta para entrar ao conectar (opcional) */
  remoteDir?: string | null
  /** Grupo para organizar a lista (opcional) */
  group?: string | null
}

export interface SshImportCandidate {
  name: string
  host: string
  user: string
  port: number
  identityFile: string | null
  group: string | null
}

/** Comando salvo do terminal (geral ou só de uma conexão) */
/** Serviço: um comando que fica rodando em segundo plano (porta encaminhada, servidor de desenvolvimento…) */
export interface DeployAuthStatus {
  enabled: boolean
  /** Código confirmado para iniciar ou retomar deploy nesta execução do Ovseer */
  authenticated: boolean
}
export interface DeployAuthSetup {
  /** Chave em base32, em grupos de 4, para digitar no autenticador se o QR não puder ser lido */
  secret: string
  otpauth: string
  /** QR code em SVG com a URL otpauth */
  qrSvg: string
}

export interface Service {
  id: string
  name: string
  /** Comando de shell (pode ter várias linhas) */
  command: string
  /** Pasta onde roda (vazio: a pasta do usuário) */
  cwd: string
  /** Inicia sozinho ao abrir o app */
  autostart?: boolean
}
export interface ServiceState {
  id: string
  status: 'stopped' | 'running' | 'exited'
  pid?: number
  startedAt?: number
  /** Código de saída da última execução (null: morto por sinal) */
  exitCode?: number | null
  /** Última linha de saída, para a lista */
  lastLine?: string
  /** Portas TCP em escuta pelo processo do serviço (e filhos), detectadas enquanto roda */
  ports?: number[]
  /** Processos SSM equivalentes iniciados fora deste serviço, neste computador */
  externalPids?: number[]
}

export interface Snippet {
  id: string
  name: string
  command: string
  connectionId?: string | null
}

/**
 * local: shell na pasta do projeto, com um comando inicial opcional (ex.: "agy" para fazer login).
 * `cwd`: pasta própria da aba (terminal fixado), usada no lugar da pasta do projeto aberto.
 */
export type TerminalSpec = { kind: 'local'; command?: string; cwd?: string } | { kind: 'ssh'; connectionId: string } | { kind: 'service'; serviceId: string }

export interface FileInfo {
  path: string
  exists: boolean
  size: number
  mtime: number
}

export interface AwsStatus {
  /** Versão do AWS CLI, ou null se não instalado */
  installed: string | null
  /** Plugin do Session Manager encontrado */
  sessionManager: boolean
  /** Perfis do ~/.aws/config e ~/.aws/credentials */
  profiles: string[]
  /** Perfil em uso */
  profile: string
  /** Como o perfil se autentica: `sso` (aws sso login), `login` (aws login, credenciais do console) ou `static` (chaves fixas) */
  auth: 'sso' | 'login' | 'static'
  /** Sessão do perfil: quem está logado, ou por que não; null sem CLI ou sem perfil */
  session: { ok: true; account: string; arn: string; expiresAt: number | null } | { ok: false; error: string } | null
  checkedAt: number
}
export interface AwsInstallProgress {
  step: string
  percent: number | null
}

/** Grupo de repositórios salvo: um nome para pastas que costumam ir juntas numa conversa (seletor de repositório) */
export interface RepoGroup {
  id: string
  name: string
  /** Ícone escolhido para o grupo */
  icon?: string
  /** Pastas do grupo; a primeira vira o principal quando a conversa ainda pode trocar de repositório */
  dirs: string[]
}

export type CaptureShortcutKey = 'shift' | 'control' | 'option' | 'command'

export interface Settings {
  /** Id do tema (ver shared/themes.ts) */
  theme: string
  /** Omitido em configurações antigas, que seguem o idioma do sistema. */
  interfaceLanguage?: InterfaceLanguagePreference
  /** Endereço do Ovseer e workspace usado para as tarefas */
  ovseerUrl: string
  ovseerWorkspaceId: string | null
  /** Último prefixo usado em "Criar Feature" (feature, fix, hotfix…) */
  branchPrefix: string
  /** Fonte e tamanho do terminal integrado */
  terminalFont: string
  terminalFontSize: number
  /** 400 normal, 500 médio, 600 semi-negrito */
  terminalFontWeight: number
  sshConnections: SshConnection[]
  /** Acompanhar tarefas do Codex (app do ChatGPT) pelos registros locais */
  watchAgents: boolean
  /** Conversa do ChatGPT (Codex) → tarefa do Ovseer, ligadas pelo usuário */
  agentLinks: Record<string, string>
  snippets: Snippet[]
  provider: AiProvider
  ollamaUrl: string
  /** Modelo do Ollama */
  model: string
  /** Modelo do Claude Code (vazio = padrão da conta). Ex.: sonnet, haiku, opus */
  claudeModel: string
  /** Modelo do Codex (vazio = padrão da conta) */
  codexModel: string
  /** Modelo do Antigravity (vazio = padrão da conta) */
  agyModel: string
  /** Instruções personalizadas para os agentes (janela do agente): estilo, regras do time, o que evitar */
  agentInstructions: string
  /** Fonte da janela do agente (vazio = fonte do sistema) e tamanho do texto da conversa */
  agentFont: string
  agentFontSize: number
  /** Grid de posicionamento das janelas de agente (colunas × linhas da área útil da tela) */
  agentGrid: GridSize
  /** Checar e baixar versões novas do app sozinho */
  autoUpdate: boolean
  /** Tecla pressionada três vezes para capturar a tela no macOS (padrão: Shift) */
  captureShortcutKey?: CaptureShortcutKey
  /** Serviços em segundo plano (menu do usuário → Serviços) */
  services: Service[]
  /** Perfil do AWS CLI usado em "Entrar na AWS" (vazio: o padrão) */
  awsProfile: string
  /** Acompanha a sessão da AWS e avisa quando ela cai ou está para expirar */
  awsWatch: boolean
  recentProjects: string[]
  lastProject: string | null
  /** Tamanho e posição da janela principal na última sessão */
  mainWindowBounds?: WindowBounds
  mainWindowMaximized?: boolean
  /** Modo orquestrador: na aba Agentes, os agentes viram cartões e a conversa do selecionado aparece ao lado,
   * dentro da janela principal, em vez de cada um numa janela solta */
  /** Fila de tarefas: agentes em espera que já terminaram uma tarefa continuam disponíveis (continuam a conversa
   * quando a tarefa nova é do mesmo assunto; senão, começam uma nova) */
  queueReuse: boolean
  /** Fila de tarefas: uma IA rápida decide qual conversa continuar quando a relação não é óbvia */
  queueSmart: boolean
  /** Grupos de repositórios salvos pelo seletor da conversa: um nome para um conjunto de pastas */
  repoGroups: RepoGroup[]
  /** Ícones escolhidos para repositórios, pela pasta */
  repoIcons: Record<string, string>
  /** Ícones antigos de conversas já foram promovidos para grupo/repositório */
  agentIconsPromoted?: boolean
  /** Ao abrir o app, reabre os agentes que estavam abertos ao fechar (conversas retomadas, em espera, a da área do orquestrador) */
  restoreAgents: boolean
  /** Respostas dos pedidos do gerenciador em voz, usando o Phonon local */
  managerConversationVoice: boolean
}

export interface VoiceStatus {
  platform: NodeJS.Platform
  arch: string
  supported: boolean
  installed: boolean
  modelReady: boolean
  voiceReady: boolean
  ready: boolean
  installing: boolean
  /** O servidor do Ovseer libera o download do modelo para a conta conectada: o usuário não digita token */
  serverToken?: boolean
}

/** Situação da atualização do app. `unsupported`: rodando em desenvolvimento, sem pacote instalado */
export interface UpdateState {
  status: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error' | 'unsupported'
  /** Versão instalada */
  current: string
  /** Versão nova encontrada */
  version?: string
  percent?: number
  error?: string
  /** Última checagem que terminou sem versão nova */
  checkedAt?: number
}

export interface StepResult {
  label: string
  ok: boolean
  detail?: string
  /** Mensagem original do Git, mostrada só em "Detalhes técnicos" */
  tech?: string
}

export interface CreatedCommit {
  sha: string
  message: string
}

export interface OperationResult {
  ok: boolean
  steps: StepResult[]
  /** Commits criados pela operação, na ordem */
  commits?: CreatedCommit[]
  error?: string
  prUrl?: string | null
}

export interface FeaturePreview {
  branch: string | null
  baseRef: string | null
  localCommits: number
  /** Commits no remoto que ainda não estão no trabalho local */
  remoteNew: number
  changedFiles: number
  hasRemote: boolean
  dirty: boolean
}

/** Provedores da conversa de agente; Ollama usa a API local em vez de um CLI de agente. */
export type CliProvider = 'claude' | 'codex' | 'agy' | 'ollama'
export type CliUpdateProvider = Exclude<CliProvider, 'ollama'>
/** CLIs com login gerenciado nas Configurações */
export type AuthProvider = 'claude' | 'codex'

/** Nível de esforço (raciocínio) do agente; cada CLI aceita um subconjunto (ver shared/models.ts) */
export type AgentEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra'

/** Modelo conhecido de um CLI (catálogo do próprio CLI ou visto nas sessões) */
export interface ModelInfo {
  id: string
  label: string
  description?: string
  /** Níveis de esforço aceitos por este modelo (ausente = os padrões do provedor) */
  efforts?: AgentEffort[]
  defaultEffort?: AgentEffort
}

/** plan: só lê e propõe um plano; full: Controle Total, sem perguntas nem sandbox */
/**
 * `checklist`: como `plan`, mas o plano termina com um checklist que o app marca durante a implementação.
 * `architect`: descoberta rápida → conceito visual → plano com checklist → execução (ver shared/architect.ts).
 */
export type AgentMode = 'plan' | 'checklist' | 'architect' | 'full'

/** Pedido para abrir a janela exclusiva de um agente */
export interface AgentChatOpen {
  /** Preferência 1,5x exclusiva desta conversa (novas começam desligadas). */
  fast?: boolean
  provider: CliProvider
  model: string
  effort: AgentEffort
  mode: AgentMode
  cwd: string
  /** Outros repositórios do espaço de trabalho: o agente vê e edita todos ao mesmo tempo (cwd é o principal) */
  extraDirs?: string[]
  /** Primeira tarefa, enviada assim que a janela abrir */
  firstMessage?: string
  /** Tarefa enviada pelo gerenciador ao criar este agente */
  managerTaskId?: string
  /** Arquivos que vão junto com a primeira tarefa (caminhos; os temporários ganham uma cópia da conversa) */
  firstFiles?: string[]
  /** Metadados dos anexos quando a primeira tarefa veio do gerenciador */
  firstAttachments?: AgentAttachment[]
  /** Começa escondida: a conversa roda sem janela na tela, em segundo plano (o gerenciador a mostra quando pedido) */
  hidden?: boolean
  /** Continuar uma conversa já existente (id da sessão do CLI) */
  resumeId?: string
  /** Agente em espera: nasce pronto, sem conversa, e pega tarefas da fila */
  standby?: boolean
  /** Nasce sem chamar atenção: não toma a área da conversa */
  quiet?: boolean
  /** Em janela própria, fora da área do orquestrador ("Abrir em janela" no cartão) */
  floating?: boolean
}

/** Tarefa da fila: o próximo agente em espera disponível (do mesmo repositório, se a tarefa tiver um) a pega */
/** Observação do usuário numa tarefa em raciocínio */
export interface QueueNote {
  at: number
  text: string
}
export interface QueueTask {
  id: string
  text: string
  /** Repositório onde deve rodar (ausente: qualquer agente em espera serve) */
  cwd?: string
  /** Outros repositórios do espaço de trabalho (um grupo): o agente que pegar a tarefa vê todos */
  extraDirs?: string[]
  /** Anexos e configuração escolhidos na conversa do gerenciador */
  attachments?: AgentAttachment[]
  config?: Pick<AgentChatOpen, 'provider' | 'model' | 'effort' | 'mode'>
  status: 'queued' | 'running' | 'done' | 'failed'
  /** Pedido da conversa do gerenciador: pode ir a qualquer agente relacionado, ou abrir um novo */
  managed?: boolean
  /** Chamada de voz do gerenciador à qual este pedido pertence. */
  managerSessionId?: string
  /** Ação de interface validada pelo gerenciador, sem delegar uma tarefa de código. */
  managerUiAction?: { type: 'newAgent'; cwd: string } | { type: 'showAgent'; uid: string }
  /** Resposta do próprio gerenciador baseada na situação dos agentes ou pedindo um projeto exato */
  reply?: string
  /** Versão curta da resposta para o modo conversa, sem ler os detalhes exibidos no chat */
  spokenReply?: string
  /** Projetos aceitos para continuar um pedido que ficou aguardando escolha */
  projectChoices?: { cwd: string; label: string }[]
  /** Mensagem curta que confirma uma escolha por voz e aponta para o pedido retomado */
  resumedTaskId?: string
  /** O agente raiz está decidindo se responde ou delega, sem bloquear a interface */
  managerThinking?: boolean
  /** A chamada ao modelo do agente raiz falhou; permite repetir a decisão */
  managerBrainFailed?: boolean
  /** Agente específico escolhido pelo agente raiz para continuar o pedido */
  preferredUid?: string
  /** Fila de raciocínio: ainda não vai para um agente; um agente de leitura analisa e o usuário comenta até mover para a execução */
  stage?: 'reasoning'
  /** Análise do agente de raciocínio (markdown), quando e se está sendo refeita */
  analysis?: string
  analyzedAt?: number
  analyzing?: boolean
  analysisError?: string
  /** Observações do usuário, em ordem: cada uma dispara uma revisão da análise */
  notes?: QueueNote[]
  createdAt: number
  /** Agente que a pegou */
  uid?: string
  /** Conversa em que rodou (para reabrir depois) */
  sessionId?: string
  agentTitle?: string
  startedAt?: number
  finishedAt?: number
  /** Como o agente foi escolhido: continuou uma conversa relacionada, ou começou do zero */
  via?: 'related' | 'fresh' | 'new'
  /** Explicação curta da escolha (ex.: o título da conversa continuada) */
  reason?: string
}

export interface AgentWindowInfo extends AgentChatOpen {
  uid: string
  /** Ícone escolhido para esta conversa (símbolo local ou imagem PNG) */
  icon?: string
  /** Nome da pasta do projeto */
  project: string
  branch: string | null
  /** Id da sessão do CLI (definido depois da primeira resposta) */
  sessionId: string | null
  running: boolean
  /** Tarefas em segundo plano do Claude Code ainda rodando depois da resposta (a conversa continua quando terminarem) */
  bgTasks?: BackgroundTask[]
  /** Título da conversa: dado pela IA depois da primeira resposta, ou pelo usuário */
  title: string
  /** O usuário renomeou: a IA não mexe mais */
  renamed: boolean
  /** Conversa que estava aberta antes de "Nova conversa": dá para voltar a ela até a nova receber a primeira mensagem */
  previousSessionId?: string | null
  /** "Nova conversa a partir desta": contexto curto da anterior, que vai escondido com a primeira mensagem */
  handoff?: AgentHandoff | null
}

/** Contexto curto trazido de outra conversa */
export interface AgentHandoff {
  text: string
  /** Título da conversa de onde veio */
  from: string
  /** A IA ainda está resumindo: o texto atual é o resumo automático, sem IA */
  pending: boolean
  /** Veio de uma consciência salva na conta do Ovseer (`from` é o nome dela), não do resumo de uma conversa */
  consciousness?: boolean
}
/** O que a janela manda para montar o contexto: o resumo automático e a transcrição condensada (para a IA) */
export interface HandoffMaterial {
  digest: string
  transcript: string
}

/** Arquivo anexado a uma mensagem: imagens vão em linha; os demais pelo caminho (o agente lê com as ferramentas) */
export interface AgentAttachment {
  name: string
  /** Caminho absoluto no computador (original ou cópia guardada pelo app) */
  path: string
  mime: string
  size: number
  kind: 'image' | 'audio' | 'file'
}

/** Opções de uma mensagem enviada ao agente (podem mudar a cada mensagem) */
export interface AgentSendOptions {
  /** Entrega periódica: o processo principal verifica a sessão antes de enviar. */
  scheduledRun?: { id: string; sessionId: string }
  model: string
  effort: AgentEffort
  mode: AgentMode
  /** Modo rápido do Codex (respostas cerca de 1,5x mais rápidas, gastando mais do limite da assinatura) */
  fast?: boolean
  /** Troca de provedor: só vale antes da primeira mensagem (a sessão de um CLI não é legível pelo outro) */
  provider?: CliProvider
}

/** Evento da conversa, já traduzido do formato de cada CLI */
/** Tarefa em segundo plano do Claude Code (comando ou subagente) que continua depois da resposta */
export interface BackgroundTask {
  id: string
  description: string
  /** `local_bash`, `local_agent`… como o CLI diz */
  kind?: string
}

export type AgentChatEvent =
  | { type: 'fastPreference'; enabled: boolean }
  | { type: 'subagent'; update: import('./subagents').SubagentUpdate }
  | { type: 'scheduledStart'; runId: string }
  | { type: 'session'; sessionId: string; model?: string }
  | { type: 'text'; delta: string }
  | { type: 'thinking'; delta?: string }
  | { type: 'tool'; id: string; name: string; title: string; detail?: string }
  | { type: 'toolResult'; id: string; ok: boolean; output?: string }
  | { type: 'files'; paths: string[]; stats?: Record<string, FileStat | null>; repos?: Record<string, FileRepo> }
  | { type: 'done'; ok: boolean; error?: string; durationMs?: number; costUsd?: number }
  | { type: 'title'; title: string }
  /** Quanto da janela de contexto está ocupado (Claude Code: a cada mensagem do assistente); null: tamanho da janela desconhecido */
  | { type: 'context'; context: AgentContext | null }
  /** O resumo da IA para o contexto trazido de outra conversa chegou (ou falhou: vem o automático, sem `pending`) */
  | { type: 'handoff'; handoff: AgentHandoff }
  /** O agente gravou o plano num arquivo dele (Claude Code, em ~/.claude/plans): `text` é o conteúdo, para aparecer na conversa */
  | { type: 'plan'; path: string; text?: string }
  /** Tarefas em segundo plano ainda rodando (o processo fica vivo e a conversa continua quando terminarem); `finished`: a que acabou de terminar */
  | { type: 'background'; tasks: BackgroundTask[]; finished?: { description: string; status: string; summary?: string } }

/** Linhas acrescentadas e removidas num arquivo alterado pelo agente (null: binário ou fora do git) */
export interface FileStat {
  add: number
  del: number
}

/** Repositório de um arquivo alterado fora do projeto da janela (chave: caminho como veio do agente) */
export interface FileRepo {
  /** Raiz do repositório (pasta com .git) */
  root: string
  /** Nome da pasta do repositório */
  name: string
}

/** Bloco de uma resposta do agente, como fica na janela e na transcrição guardada */
export type AgentBlock =
  /** `plan`: o plano que o agente gravou num arquivo dele, trazido para a conversa (atualizado no lugar a cada edição) */
  | { kind: 'text'; text: string; plan?: boolean }
  | { kind: 'tool'; id: string; name: string; title: string; detail?: string; ok: boolean | null; output?: string; open: boolean }
  | { kind: 'files'; paths: string[]; stats?: Record<string, FileStat | null>; repos?: Record<string, FileRepo> }

/** Uma vez da conversa: pedido do usuário e a resposta do agente */
export interface AgentTurn {
  /** Esta mensagem foi entregue por um agendamento da própria conversa. */
  scheduled?: boolean
  scheduledName?: string
  id: string
  user: string
  /** Pedido feito pelo app, não digitado pelo usuário (ex.: o aviso de pressa): não aparece como mensagem na conversa */
  silent?: boolean
  attachments: AgentAttachment[]
  blocks: AgentBlock[]
  running: boolean
  thinking: boolean
  /** Última atividade vista enquanto roda (linha de andamento) */
  activity?: 'thinking' | 'tools' | 'writing'
  startedAt?: number
  /** Enviada no "agora" com o agente trabalhando: início do trabalho que ela continua (o contador segue dele) */
  workSince?: number
  /** Encerrada para dar lugar a uma mensagem enviada no "agora": o trabalho segue na próxima, então não mostra a duração */
  superseded?: boolean
  error?: string
  durationMs?: number
  costUsd?: number
  /** Modo em que o pedido foi enviado (em `plan`, ao terminar o app pergunta se deseja implementar) */
  mode?: AgentMode
  /** Modo Arquiteto: estado da conversa (etapa, resumo aprovado e conceito visual), guardado na vez da descoberta */
  arch?: ArchState
  /** Implementação de um plano com checklist: os itens, marcados conforme o agente avisa que concluiu */
  checklist?: ChecklistItem[]
  /** "Gerar consciência": a resposta desta vez é o documento, salvo na conta do Ovseer com este nome */
  consciousness?: { name: string; saved?: boolean; error?: string }
}

export interface GridSize {
  cols: number
  rows: number
}

/** Área escolhida no grid de posicionamento: a tela dividida em `cols` × `rows`, célula inicial (0-based) e extensão */
export interface GridPlacement extends GridSize {
  col: number
  colSpan: number
  row: number
  rowSpan: number
}

/** Um monitor, para o gerenciador de agentes escolher em qual deles organizar as janelas */
export interface DisplayInfo {
  id: number
  /** Nome do monitor (o do sistema, ou "Tela N") */
  label: string
  /** Área útil, sem a barra de menus e o Dock */
  width: number
  height: number
  /** É onde a janela principal do app está */
  current: boolean
}

/** Célula do grid coberta por uma janela de agente: a desta janela (`own`) ou a de outro agente (com o título dele) */
export interface GridCell {
  col: number
  row: number
  own: boolean
  title: string
}

export interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
}

/** Conversa aberta pelo Ovseer, guardada para reabrir depois (a sessão continua no CLI) */
/** Situação de uma conversa de agente: sem conversa, trabalhando, aguardando resposta do usuário, concluída ou com falha */
export type AgentStatus = 'idle' | 'live' | 'waiting' | 'done' | 'error'

/** Janela de contexto do agente: tokens já ocupados e o tamanho total; `compacted`: o CLI resumiu a conversa nesta vez */
export interface AgentContext {
  used: number
  window: number
  compacted?: boolean
}

/** Pedido que espera o usuário numa janela de agente: uma pergunta do agente ou a aprovação do plano */
export type AgentAsk =
  | { kind: 'question'; text: string; options: { label: string; detail?: string; recommended?: boolean }[]; index: number; total: number; /** Opção já escolhida nesta pergunta */ current?: string | null }
  | {
      kind: 'plan'
      options: { mode: AgentMode; label: string; detail: string; /** Selo ao lado da opção ("Padrão", "Modo anterior") */ pill?: string }[]
      /** Texto do plano, em Markdown */
      plan: string
      /** Textos próprios do cartão (a descoberta do Modo Arquiteto usa o mesmo cartão com outra pergunta) */
      title?: string
      see?: string
      stay?: { label: string; detail: string }
      adjustHint?: string
    }

/** Verificações vistas nos comandos da última resposta do agente (ausente: não rodou) */
export interface AgentChecks {
  /** Testes: passaram? e quantos, quando a saída diz */
  tests?: { ok: boolean; count?: number }
  /** Checagem de tipos: true/false; null quando alterou código tipado sem rodar */
  typecheck?: boolean | null
  build?: boolean
  /** Rodou algum comando de deploy */
  deploy?: boolean
}

/** Resumo do dia das conversas com agentes (Histórico): para acompanhar e copiar para a daily */
export interface DaySummary {
  /** Meia-noite do dia (ms) */
  day: number
  /** Conversas com atividade no dia */
  agents: number
  /** Arquivos diferentes alterados */
  files: number
  /** Comandos de deploy rodados */
  deploys: number
  /** O que ficou pendente: typecheck não rodado, testes falhando, conversas esperando ou interrompidas */
  pending: string[]
  /** Conversas concluídas, da mais recente para a mais antiga */
  delivered: { title: string; project: string; detail: string }[]
}

/** Resumo de uma janela de agente aberta, publicado por ela para o gerenciador de agentes */
export interface AgentSnapshot {
  /** Agendamentos ativos da conversa, para o indicador na lista de agentes. */
  schedule?: import('./schedules').ScheduleSummary
  missionProgress?: import('./agentMissionProgress').AgentMissionProgress
  /** Subagentes nativos desta sessão, com a hierarquia fornecida pelo CLI. */
  subagents?: import('./subagents').SubagentSummary[]
  uid: string
  /** Última resposta da conversa; permanece igual ao fechar e reabrir o app */
  lastTurnId?: string
  /** Posição persistente da última resposta concluída (maior = mais recente) */
  doneOrder?: number
  /** Ícone escolhido para esta conversa */
  icon?: string
  title: string
  project: string
  provider: CliProvider
  /** Nome legível do modelo */
  model: string
  /** Modelo, esforço e modo atuais da janela (o gerenciador oferece o mesmo composer) */
  modelId: string
  effort: AgentEffort
  mode: AgentMode
  status: AgentStatus
  /** Modo rápido do Codex usado na resposta em andamento */
  fast?: boolean
  /** Desde quando está nessa situação (ms) */
  since: number
  /** Último pedido do usuário (o que estava em andamento, quando falhou) */
  lastUser: string
  error?: string
  /** Trabalhando: o que está fazendo agora */
  activity?: string
  /** Primeira linha da última resposta */
  summary?: string
  /** Arquivos alterados na última resposta */
  files?: { count: number; add: number; del: number }
  /** Caminhos alterados na última resposta (como vieram do agente: relativos à pasta dele ou absolutos) */
  paths?: string[]
  /** Pasta onde o agente trabalha */
  cwd: string
  /** Outros repositórios desta conversa, para identificar um grupo salvo no card */
  extraDirs?: string[]
  /** Trabalhando: início do trabalho atual e o último sinal do agente (texto, ferramenta, pensamento) */
  startedAt?: number
  lastEventAt?: number
  /** Último comando ou ferramenta usada */
  lastTool?: string
  checks?: AgentChecks
  ask?: AgentAsk
  /** Checklist da implementação em andamento (ou da última), para o gerenciador */
  checklist?: ChecklistItem[]
  /** O que a conversa espera do usuário quando não há cartão para responder (ex.: aprovar o conceito visual) */
  note?: string
  /** Situação da janela, preenchida pelo processo principal: escondida, e se fechar só a esconde (segundo plano) */
  hidden?: boolean
  background?: boolean
  /** É a conversa mostrada na área ao lado dos cartões */
  docked?: boolean
  /** Está em janela própria ("Abrir em janela"); o cartão continua aqui */
  floating?: boolean
  /** Agente em espera (pega tarefas da fila quando está sem conversa) */
  standby?: boolean
  /** A conversa pode ser fixada (já tem sessão e mensagens) e se está fixada */
  canPin?: boolean
  pinned?: boolean
  /** Janela de contexto (bateria do cartão), preenchida pelo processo principal; ausente quando o CLI não informa */
  context?: AgentContext
  /** O usuário está escrevendo para este agente: o rascunho do campo de mensagem (ou "N anexos", sem texto) */
  draft?: string
  /** Última interação sua com a conversa (mensagem enviada, resposta ao cartão) ou a abertura dela: a ordem dos cartões */
  interactedAt?: number
}

/** Ação feita no gerenciador de agentes e executada pela janela do agente */
export type AgentAction =
  | { type: 'scheduled'; runId: string; sessionId: string; name?: string; text: string; model: string; effort: AgentEffort; mode: AgentMode }
  | { type: 'decide'; choice: string | null }
  | { type: 'plan'; mode: AgentMode }
  /** Fecha o cartão (continuar planejando / responder pelo campo) */
  | { type: 'dismiss' }
  /** Mostra outra pergunta do cartão */
  | { type: 'nav'; index: number }
  /** Mensagem nova (ou resposta ao cartão); modelo, esforço e modo trocam os da janela quando vêm */
  | { type: 'reply'; text: string; model?: string; effort?: AgentEffort; mode?: AgentMode; attachments?: AgentAttachment[] }
  /** Pedido do gerenciador: sempre entra como mensagem nova, após o trabalho atual */
  | { type: 'enqueue'; taskId: string; text: string; attachments?: AgentAttachment[]; model?: string; effort?: AgentEffort; mode?: AgentMode }
  | { type: 'retry' }
  /** Agente parado há tempo: avisa que há pressa (o mesmo do Acelerar) */
  | { type: 'nudge' }
  /** Fixa/solta a conversa no topo da lista (o mesmo alfinete do cabeçalho da janela) */
  | { type: 'pin' }
  /** Conversa nova na mesma janela, sem perguntar (a fila de tarefas devolve o agente à espera) */
  | { type: 'newChat' }
  /** Abre a conversa numa janela própria; o cartão continua no orquestrador */
  | { type: 'popOut' }
  /** Traz a conversa de volta para a área ao lado dos cartões */
  | { type: 'dock' }

export interface AgentHistoryItem {
  /** Preferência 1,5x salva para esta sessão, independente da última tarefa executada. */
  fast?: boolean
  sessionId: string
  /** Ícone escolhido para esta conversa */
  icon?: string
  provider: CliProvider
  model: string
  effort: AgentEffort
  mode: AgentMode
  cwd: string
  project: string
  /** Outros repositórios do espaço de trabalho da conversa */
  extraDirs?: string[]
  /** Título (da IA, do usuário, ou o primeiro pedido resumido) */
  title: string
  renamed?: boolean
  /** Fixada pelo usuário: fica no topo da lista e não é descartada pelo limite do histórico */
  pinned?: boolean
  /** Situação quando a conversa foi gravada pela última vez (conversas antigas não têm) */
  status?: AgentStatus
  /** Posição e tamanho da janela quando foi fechada, para reabrir no mesmo lugar */
  bounds?: WindowBounds
  createdAt: number
  updatedAt: number
  turns: number
}

/** Janela de limite de uso da assinatura (5 horas ou semanal): percentual usado e quando zera */
export interface UsageWindow {
  pct: number
  resetsAt: number | null
}

export interface ProviderUsage {
  fiveHour: UsageWindow | null
  week: UsageWindow | null
  plan?: string
  /** Quando o dado foi obtido */
  at: number
  error?: string
}

/** Consumo das assinaturas Claude, ChatGPT (Codex) e Antigravity */
export interface UsageInfo {
  claude: ProviderUsage | null
  codex: ProviderUsage | null
  /** Antigravity: limites do `/usage` do CLI; `plan` é a conta conectada */
  agy: ProviderUsage | null
}

/** Arquivo aberto no editor; `content` nulo quando não dá para mostrar (binário, grande demais) e `reason` diz o porquê */
export interface SourceFile {
  path: string
  content: string | null
  reason?: string
  mtimeMs?: number
  /** Só para .env*: o git ignora este arquivo */
  ignored?: boolean
}

/** Versão instalada de um CLI e a mais recente publicada (`latest` nula: não deu para consultar) */
export interface CliUpdateInfo {
  current: string
  latest: string | null
  available: boolean
}
/** Por CLI; nulo quando o CLI não está instalado */
export type CliUpdates = Record<CliUpdateProvider, CliUpdateInfo | null>

/** Modelos de cada CLI: vistos nas sessões recentes (ids reais) e o catálogo que o CLI guarda localmente */
export interface KnownModels {
  claude: string[]
  codex: string[]
  ollama: string[]
  /** Catálogo do Codex (~/.codex/models_cache.json), na ordem do app */
  codexCatalog: ModelInfo[]
  /** Catálogo do Antigravity (`agy models`) */
  agyCatalog: ModelInfo[]
  /** Modelos instalados no servidor Ollama local */
  ollamaCatalog: ModelInfo[]
  agy: string[]
}

export interface AuthStatus {
  installed: boolean
  loggedIn: boolean
  /** Ex.: e-mail e plano da conta */
  detail?: string
  error?: string
}

export type AuthEvent =
  | { type: 'url'; url: string }
  | { type: 'needsCode' }
  | { type: 'done'; ok: boolean; error?: string; status?: AuthStatus }

export interface OvseerUser {
  id: string
  name: string
  email: string
  avatarUrl?: string | null
}

export interface OvseerWorkspace {
  id: string
  name: string
}

export interface OvseerStatus {
  connected: boolean
  url: string
  user?: OvseerUser
  workspaces?: OvseerWorkspace[]
  error?: string
}

export interface OvseerTask {
  id: string
  /** Chave legível, ex.: ROAD-2 */
  key: string
  title: string
  /** Status técnico e o rótulo exibido (ex.: "paused" / "Pausado") */
  status: string
  statusLabel: string
  priority?: string | null
  assignedToMe?: boolean
  /** Posso enviar a entrega (sou o executor, plano aprovado, nada em validação) */
  canDeliver?: boolean
  /** Etapa do fluxo, igual à tela de tarefas do Ovseer (plan_pending, execution, paused…) */
  section?: string
  owner?: { name: string; avatarUrl: string | null } | null
}

export interface OvseerTaskDetail {
  id: string
  key: string
  title: string
  status: string
  section: string
  priority: string | null
  plan: string
  dueDate: string | null
  owner: { name: string; avatarUrl: string | null } | null
  isExecutor: boolean
  planReview: { status: string; note: string | null; hasAudio: boolean; rejectionReason: string | null; guidanceNeedsAck: boolean }
  completion: { status: string; rejectionReason: string | null }
  attachments: { index: number; name: string; type: string; size: number | null; audio: boolean }[]
}

export interface OvseerComment {
  id: string
  author: string
  text: string
  date: string | null
}

export interface OvseerDeliveryInput {
  adherence: 'as_planned' | 'changed'
  summary?: string
  commitUrl?: string
  /** id da sugestão (commit vinculado pelo Ovseer), quando o commit veio da lista */
  commitEventId?: string
  pullRequestUrl?: string
}

export interface OvseerDeliveryCommit {
  id: string
  title: string
  url: string
  repository: string | null
  occurred_at: string | null
}

export interface OvseerMember {
  id: string
  name: string
  avatarUrl: string | null
  me: boolean
}

export interface OvseerNewTask {
  workspaceId: string
  title: string
  plan: string
  ownerId: string
  priority: 'low' | 'medium' | 'high' | 'urgent'
  /** AAAA-MM-DD */
  dueDate?: string | null
}

export interface OvseerLinkInput {
  workspaceId: string
  repo: { name: string; url?: string | null }
  branch: string | null
  commits: { taskId: string; sha: string; message: string; url?: string | null; committedAt: string }[]
}

export interface PublishInfo {
  /** Usuário do GitHub CLI (gh) logado, se houver */
  ghUser: string | null
  suggestedName: string
}

export interface ProviderStatus {
  claude: string | null
  codex: string | null
  agy: string | null
  ollama: boolean
  ollamaInstalled: boolean
}

export interface OvseerApi {
  skillsList(): Promise<import('./skills').LibrarySkill[]>
  skillRead(id: string): Promise<import('./skills').SharedSkill>
  skillCreate(input: import('./skills').SkillInput): Promise<import('./skills').SharedSkill>
  skillUpdate(id: string, input: import('./skills').SkillInput, version: number): Promise<import('./skills').SharedSkill>
  skillEnable(id: string, enabled: boolean): Promise<void>
  /** Consciências salvas na conta do Ovseer (sem o documento), da mais recente para a mais antiga */
  consciousnessList(): Promise<import('./consciousness').ConsciousnessSummary[]>
  /** Salva na conta; o mesmo nome substitui a anterior */
  consciousnessSave(input: import('./consciousness').ConsciousnessInput): Promise<import('./consciousness').ConsciousnessSummary>
  consciousnessDelete(id: string): Promise<void>
  simulatorList(): Promise<SimulatorCatalog>
  simulatorDebugProjects(roots: string[]): Promise<SimulatorDebugProject[]>
  simulatorCheckEnvironment(roots: string[], platform: SimulatorPlatform, deviceId: string): Promise<SimulatorEnvironmentReport>
  simulatorDebugStart(root: string, deviceId: string): Promise<void>
  onSimulatorDebugProgress(cb: (progress: SimulatorDebugProgress) => void): () => void
  simulatorConnect(deviceId: string): Promise<void>
  simulatorDisconnect(): Promise<void>
  simulatorStop(deviceId: string): Promise<void>
  simulatorInput(input: SimulatorInput): Promise<void>
  onSimulatorFrame(cb: (frame: SimulatorFrame) => void): () => void
  onSimulatorError(cb: (error: { deviceId: string; message: string }) => void): () => void
  /** Gravação de tela (só no macOS) */
  recordingAvailable(): Promise<boolean>
  recordingState(): Promise<RecordingState>
  /** `thumbnails`: com a miniatura do que está em cada tela e janela agora */
  recordingSources(thumbnails?: boolean): Promise<RecordingSources>
  recordingList(): Promise<RecordingSession[]>
  recordingStart(options: RecordingStartOptions): Promise<RecordingState>
  recordingPause(): Promise<RecordingState>
  recordingResume(): Promise<RecordingState>
  recordingStop(): Promise<RecordingSession>
  /** Pergunta onde salvar e exporta; null quando o usuário desiste na escolha do arquivo */
  recordingExport(id: string, options: RecordingExportOptions): Promise<{ path: string; sizeBytes: number } | null>
  recordingCancelExport(): Promise<void>
  recordingDelete(id: string): Promise<void>
  recordingReveal(id: string): Promise<void>
  recordingRevealFile(file: string): Promise<void>
  recordingOpenPermissionSettings(): Promise<void>
  /** A voz de cada idioma de narração neste computador */
  recordingVoices(): Promise<NarrationVoice[]>
  /** Baixa a voz de um idioma; só depois de o usuário aceitar. `token`: conta do Hugging Face, quando o modelo exige */
  recordingInstallVoice(language: NarrationLanguage, token?: string): Promise<NarrationVoice>
  /** Um agente pediu para narrar num idioma cuja voz ainda não está neste computador */
  onRecordingVoiceNeeded(cb: (language: NarrationLanguage) => void): () => void
  onRecordingChanged(cb: (state: RecordingState) => void): () => void
  onRecordingFinished(cb: (event: RecordingFinished) => void): () => void
  onRecordingError(cb: (message: string) => void): () => void
  voiceStatus(): Promise<VoiceStatus>
  voiceInstall(token?: string): Promise<VoiceStatus>
  voiceTest(): Promise<void>
  voiceSpeak(uid: string, text: string): Promise<void>
  voiceCancel(uid: string): Promise<void>
  onVoiceProgress(cb: (message: string) => void): () => void
  onVoiceQueue(cb: (state: { uid: string; pending: number }) => void): () => void
  onVoicePhase(cb: (state: { uid: string; phase: 'generating' | 'playing' | 'idle' }) => void): () => void
  onVoiceError(cb: (state: { uid: string; message: string }) => void): () => void
  openProject(): Promise<RepoStatus | null>
  loadProject(path: string): Promise<RepoStatus>
  githubRepos(): Promise<RemoteRepo[] | null>
  cloneDefaults(): Promise<{ parent: string }>
  pickFolder(defaultPath: string): Promise<string | null>
  cloneRepo(url: string, parent: string, name: string): Promise<RepoStatus>
  cancelClone(): Promise<void>
  onCloneProgress(cb: (p: { phase: string; percent: number | null }) => void): () => void
  projectIcon(path: string): Promise<string | null>
  status(): Promise<RepoStatus | null>
  diff(file: FileChange): Promise<string>
  /** Arquivos do projeto (versionados e novos não ignorados), caminhos relativos à raiz */
  sourceFiles(): Promise<string[]>
  /** Resolve um caminho colado para um arquivo existente de qualquer repositório local */
  sourceResolvePath(input: string): Promise<{ root: string; path: string } | null>
  readSource(path: string): Promise<SourceFile>
  /** Imagem do projeto como data URL (png, jpg, webp, gif, svg…), para a prévia */
  readSourceImage(path: string): Promise<{ dataUrl: string; bytes: number }>
  /** Salva; com `mtimeMs`, recusa se o arquivo mudou no disco desde a leitura. Devolve o novo mtime */
  writeSource(path: string, content: string, mtimeMs?: number): Promise<number>
  /** Cria um arquivo novo (recusa se já existe); `ignored`: o git vai ignorá-lo */
  createSource(path: string, content: string): Promise<{ path: string; ignored: boolean }>
  log(limit?: number): Promise<CommitInfo[]>
  discard(files: string[]): Promise<OperationResult>
  undoLastCommit(): Promise<OperationResult>
  editLastMessage(message: string): Promise<OperationResult>
  savedChanges(): Promise<SavedChanges[]>
  branches(): Promise<BranchInfo[]>
  switchBranch(name: string, mode: 'carry' | 'stash'): Promise<OperationResult>
  createBranch(name: string): Promise<OperationResult>
  cleanupCandidates(): Promise<CleanupCandidate[]>
  deleteBranches(names: string[]): Promise<OperationResult>
  pullRequest(): Promise<PullRequestInfo | null>
  quickCheck(files: string[]): Promise<CheckFinding[]>
  aiReview(files: string[]): Promise<CheckFinding[]>
  explainCommit(hash: string): Promise<string>
  proposeResolution(file: string): Promise<{ content: string; explanation: string }>
  applyResolution(file: string, content: string): Promise<OperationResult>
  deliveryReport(plan: string, commits: string[]): Promise<{ adherence: 'as_planned' | 'changed'; summary: string }>
  draftPullRequest(taskInfo: string | null): Promise<{ title: string; body: string; base: string }>
  createPullRequest(input: { title: string; body: string; base: string; draft: boolean }): Promise<OperationResult>
  mergePullRequest(method: 'merge' | 'squash'): Promise<OperationResult>
  restoreSaved(ref: string): Promise<OperationResult>
  dropSaved(ref: string): Promise<OperationResult>
  analyze(force?: boolean, tasks?: TaskHint[]): Promise<Analysis>
  cancelAnalysis(): Promise<void>
  commitMessage(files: string[]): Promise<string>
  savedAnalysis(): Promise<{ analysis: Analysis; stale: boolean } | null>
  clearAnalysis(): Promise<void>
  saveAnalysis(a: Analysis): Promise<void>
  resolveConflict(file: string, choice: 'mine' | 'theirs' | 'resolved'): Promise<OperationResult>
  abortOperation(): Promise<OperationResult>
  continueOperation(): Promise<OperationResult>
  openInEditor(): Promise<string>
  commit(files: string[], message: string): Promise<OperationResult>
  /** Salvar versão com só alguns trechos de arquivos (índices dos trechos incluídos) */
  commitPartial(fullFiles: string[], partial: { path: string; hunks: number[] }[], message: string): Promise<OperationResult>
  commitGroups(groups: { files: string[]; message: string }[]): Promise<OperationResult>
  pull(stash: boolean): Promise<OperationResult>
  push(): Promise<OperationResult>
  publishInfo(): Promise<PublishInfo>
  publishToUrl(url: string): Promise<OperationResult>
  publishToGitHub(name: string, isPrivate: boolean): Promise<OperationResult>
  featurePreview(): Promise<FeaturePreview>
  createFeature(name: string, prefix: string): Promise<OperationResult>
  openExternal(url: string): Promise<void>
  /** Arquivos gerados pelo agente: existe/tamanho, abrir no app padrão, mostrar na pasta */
  filesInfo(paths: string[]): Promise<FileInfo[]>
  fileOpen(path: string): Promise<string>
  fileReveal(path: string): Promise<void>
  /** Copia uma imagem (PNG em data URL) para a área de transferência */
  copyImage(dataUrl: string): Promise<void>
  getSettings(): Promise<Settings>
  getSystemInterfaceLanguage(): Promise<InterfaceLanguage>
  /** Extensão incluída no app e guia de instalação; a conexão é preparada automaticamente. */
  chromeExtensionSetup(): Promise<ChromeExtensionSetup>
  /** O Chrome conectou com uma extensão mais antiga que a deste app */
  onChromeExtensionOutdated(cb: () => void): () => void
  chromeExtensionAcknowledge(revision: string): Promise<void>
  chromeExtensionCopyFolder(): Promise<void>
  chromeExtensionPrepare(): Promise<string>
  saveSettings(patch: Partial<Settings>): Promise<Settings>
  /** Configurações salvas por outra janela */
  onSettingsChanged(cb: (s: Settings) => void): () => void
  listModels(): Promise<string[]>
  detectProviders(): Promise<ProviderStatus>
  ollamaPull(model: string): Promise<void>
  /** Situação do login de um CLI (o Antigravity só informa; o login é pelo próprio comando) */
  authStatus(provider: CliProvider): Promise<AuthStatus>
  authLogin(provider: AuthProvider): Promise<void>
  authSendCode(code: string): Promise<void>
  authCancel(): Promise<void>
  authLogout(provider: AuthProvider): Promise<AuthStatus>
  onAuthEvent(cb: (e: AuthEvent) => void): () => void
  ovseerStatus(): Promise<OvseerStatus>
  ovseerLogin(): Promise<OvseerStatus>
  ovseerCancelLogin(): Promise<void>
  ovseerLogout(): Promise<OvseerStatus>
  /** Serviços em segundo plano */
  servicesStates(): Promise<ServiceState[]>
  /** Exporta os serviços para um arquivo, sem caminhos deste computador (null: cancelado) */
  /** Exporta os serviços para um arquivo (todos, ou só os de `ids`); null se o usuário cancelar */
  servicesExport(ids?: string[]): Promise<{ path: string; count: number } | null>
  /** Abre um arquivo de serviços exportado; `root` é a pasta raiz sugerida para os repositórios */
  servicesImportPick(): Promise<{ file: import('./servicesShare').ServicesFile; root: string } | null>
  /** Pasta de cada serviço do arquivo neste computador, para a pasta raiz dada (`picked`: repositórios apontados pela IA) */
  servicesImportResolve(file: import('./servicesShare').ServicesFile, root: string, picked?: Record<string, string>): Promise<import('./servicesShare').ImportedService[]>
  /** A IA procura, entre os repositórios do computador, os do arquivo que não foram achados (nome no arquivo → pasta) */
  servicesImportLocate(file: import('./servicesShare').ServicesFile, root: string): Promise<Record<string, string>>
  serviceStart(id: string): Promise<void>
  serviceStop(id: string): Promise<void>
  /** Encerra um túnel SSM equivalente iniciado fora do serviço, após validar novamente o PID */
  serviceTerminateExternal(id: string, pid: number): Promise<void>
  /** Abre (ou traz à frente) a janela com o terminal do serviço (desacoplado) */
  serviceOpenWindow(id: string): Promise<void>
  /** Da janela do serviço: volta como aba do painel do app */
  serviceReattach(id: string): Promise<boolean>
  /** No app: um serviço quer aparecer como aba do painel */
  onServiceAttachPanel(cb: (id: string) => void): () => void
  onServicesChanged(cb: (states: ServiceState[]) => void): () => void
  /** Na janela do serviço: saída acumulada e ao vivo, entrada e tamanho do terminal */
  serviceAttach(id: string, cols: number, rows: number): Promise<{ service: Service | null; state: ServiceState | null; buffer: string }>
  serviceWrite(id: string, data: string): void
  serviceResize(id: string, cols: number, rows: number): void
  onServiceData(cb: (id: string, data: string) => void): () => void
  /** Deploy pelo app, nos repositórios com .ovseer/deploy.json (ver shared/deploy.ts) */
  deployManifest(root: string): Promise<{ manifest: import('./deploy').DeployManifest | null; error?: string }>
  deploySnapshot(root: string): Promise<import('./deploy').DeploySnapshot>
  onDeployTestProgress(cb: (progress: import('./deploy').DeployTestProgress) => void): () => void
  deployOverview(): Promise<import('./deploy').DeployOverviewEntry[]>
  deployShared(): Promise<import('./deploymentFeed').DeploymentFeed>
  deploySharedRefresh(): Promise<void>
  onDeployShared(cb: (state: import('./deploymentFeed').DeploymentFeed) => void): () => void
  /** Sobe o console de deploy como serviço (reaproveita o cadastrado com o mesmo comando e pasta) */
  deployStartConsole(root: string): Promise<void>
  /** Trava compartilhada entre computadores, consultada pelo console */
  deployLock(root: string): Promise<import('./deploy').DeployLock>
  /** `target`: alvo escolhido, nos projetos cujo manifesto declara targets */
  deployPlan(root: string, typesenseFirst: boolean, target?: string): Promise<import('./deploy').DeployPlanResult>
  /** Iniciar e retomar exigem o código no primeiro deploy da execução; liberar a trava sempre exige */
  deployRun(root: string, planId: string, code?: string): Promise<import('./deploy').DeployOperation>
  deployCancel(root: string, operationId: string, tag: string): Promise<void>
  deployResume(root: string, tag: string, code?: string): Promise<import('./deploy').DeployOperation>
  deployReleaseLock(root: string, code?: string): Promise<import('./deploy').DeployLock>
  /** Verificação em duas etapas do deploy (Configurações → Deploy): QR code para o autenticador do telefone */
  deployAuthStatus(): Promise<DeployAuthStatus>
  deployAuthBegin(): Promise<DeployAuthSetup>
  deployAuthConfirm(code: string): Promise<DeployAuthStatus>
  deployAuthDisable(code: string): Promise<DeployAuthStatus>
  deployLog(root: string, tag: string, phase: string): Promise<string>
  deployOpenConsole(root: string): Promise<void>
  /** AWS: instalação do CLI, perfis e sessão (Configurações → AWS) */
  awsStatus(): Promise<AwsStatus>
  awsInstall(): Promise<void>
  onAwsInstallProgress(cb: (p: AwsInstallProgress) => void): () => void
  awsLogin(profile: string): Promise<AwsStatus>
  onAwsLoginOutput(cb: (line: string) => void): () => void
  awsCancelLogin(): Promise<void>
  awsLogout(profile: string): Promise<AwsStatus>
  onAwsChanged(cb: (s: AwsStatus) => void): () => void
  onAwsAlert(cb: (a: { title: string; body: string }) => void): () => void
  ovseerTasks(workspaceId: string): Promise<OvseerTask[]>
  ovseerLink(workspaceId: string, links: { taskId: string; sha: string; message: string }[]): Promise<number>
  ovseerMembers(workspaceId: string): Promise<OvseerMember[]>
  ovseerCreateTask(input: OvseerNewTask): Promise<{ id: string; code: string }>
  /** Liga/desliga o canal em tempo real (a interface chama quando conecta/desconecta) */
  ovseerLive(on: boolean): Promise<void>
  ovseerDelivery(taskId: string): Promise<{ commits: OvseerDeliveryCommit[]; pullRequestUrl: string | null; plan: string }>
  ovseerSubmitDelivery(taskId: string, input: OvseerDeliveryInput): Promise<void>
  ovseerTaskDetail(taskId: string): Promise<OvseerTaskDetail>
  ovseerSetStatus(taskId: string, status: 'doing' | 'paused' | 'blocked', acknowledged: boolean): Promise<void>
  ovseerAttachmentUrl(taskId: string, index: number): Promise<string>
  ovseerApprovalAudioUrl(taskId: string): Promise<string>
  ovseerComments(taskId: string): Promise<OvseerComment[]>
  /** Cria (ou troca para) a linha de trabalho da tarefa */
  startTaskBranch(key: string, title: string): Promise<OperationResult>
  ovseerUpload(taskId: string, file: { name: string; type: string; data: ArrayBuffer }, purpose?: 'plan_audio'): Promise<void>
  /** Pede acesso ao microfone ao sistema (macOS); true se liberado */
  requestMicrophone(): Promise<boolean>
  /** Transcreve um áudio WAV em texto, neste computador (só no macOS 26 ou mais novo); `terms` são nomes a favorecer */
  transcribeAudio(wav: Uint8Array, terms?: string[]): Promise<string>
  onOvseerChange(cb: () => void): () => void
  onOvseerLive(cb: (live: boolean) => void): () => void
  onMenu(cb: (action: string) => void): () => void
  agents(): Promise<AgentSession[]>
  /** Situação de vários projetos de uma vez (sem acessar o servidor) */
  projectsOverview(roots: string[]): Promise<ProjectOverview[]>
  setWatchAgents(on: boolean): Promise<void>
  onAgents(cb: (list: AgentSession[]) => void): () => void
  onAgentFinished(cb: (s: AgentSession) => void): () => void
  /** A janela principal deve abrir este arquivo no editor (link de arquivo clicado numa conversa) */
  onSourceOpen(cb: (o: { root: string; path: string }) => void): () => void
  setWindowTheme(background: string, symbols: string): void
  /** Arrasto manual da janela: `begin` marca a posição inicial; depois, deslocamentos em pixels desde o clique */
  windowDrag(dx: number, dy: number, begin?: boolean): void
  /** Janela exclusiva de um agente de IA (Claude Code ou Codex) */
  agentOpen(opts: AgentChatOpen): Promise<AgentWindowInfo>
  agentInfo(uid: string): Promise<AgentWindowInfo | null>
  agentSetFast(uid: string, on: boolean): Promise<boolean>
  agentSubagent(uid: string, id: string): Promise<import('./subagents').SubagentDetail | null>
  agentScheduleSummary(uid: string): Promise<import('./schedules').ScheduleSummary>
  onSchedulesChanged(cb: () => void): () => void
  agentSend(uid: string, text: string, opts: AgentSendOptions, attachments?: AgentAttachment[]): Promise<void>
  agentCancel(uid: string): Promise<void>
  /** Conversa nova na mesma janela, com o mesmo agente (interrompe a resposta em curso) */
  agentNewChat(uid: string): Promise<void>
  /** Conversa nova que dá sequência à atual: leva um contexto curto, que vai escondido com a primeira mensagem */
  agentNewChatFrom(uid: string, material: HandoffMaterial): Promise<void>
  /** Descarta o contexto trazido: a conversa nova começa do zero */
  agentDropHandoff(uid: string): Promise<void>
  /** Traz uma consciência salva para esta conversa: vai escondida com a primeira mensagem */
  agentImportConsciousness(uid: string, id: string): Promise<AgentHandoff>
  /** Volta à conversa anterior a "Nova conversa"; false se a nova já começou */
  agentBack(uid: string): Promise<boolean>
  /** Entrega a mensagem ao agente no meio da resposta, sem interromper (só Claude). false: não havia resposta em andamento */
  agentSteer(uid: string, text: string, attachments?: AgentAttachment[], opensTurn?: boolean): Promise<boolean>
  /** Escolher arquivos para anexar (diálogo do sistema) */
  agentPickFiles(uid: string): Promise<AgentAttachment[]>
  /** Guarda um arquivo sem caminho (imagem colada, gravação) e devolve o anexo */
  agentSaveBlob(uid: string, file: { name: string; type: string; data: ArrayBuffer }): Promise<AgentAttachment>
  /** Anexo arrastado do sistema: arquivo em pasta temporária vira uma cópia guardada pelo app */
  agentKeepFile(uid: string, path: string): Promise<AgentAttachment>
  /** Imagem anexada como data URL, para a miniatura e a visão ampliada (null se não dá para mostrar) */
  agentImage(path: string): Promise<string | null>
  /** Miniatura temporária da captura: imagem, arrasto do arquivo e fechamento. */
  onCaptureImage(cb: (dataUrl: string) => void): () => void
  captureDrag(): void
  captureClose(): void
  /** Caminho real de um arquivo arrastado para a janela (vazio se não houver) */
  filePath(file: File): string
  /** Histórico de conversas abertas pelo Ovseer (todas, ou só de um projeto) */
  agentHistory(cwd?: string): Promise<AgentHistoryItem[]>
  /** Guarda a transcrição da janela (só depois que a sessão do CLI existe) */
  agentSaveTranscript(uid: string, turns: AgentTurn[]): Promise<void>
  /** Repositório de cada arquivo fora do projeto da janela (para cards de transcrições antigas, sem essa informação) */
  agentFileRepos(uid: string, paths: string[]): Promise<Record<string, FileRepo>>
  /** Link de arquivo clicado na conversa: abre no editor da janela principal (fora de um repositório, no app do sistema) */
  agentOpenFile(uid: string, p: string): Promise<'editor' | 'system' | 'missing'>
  agentLoadTranscript(sessionId: string): Promise<AgentTurn[] | null>
  agentForget(sessionId: string): Promise<void>
  /** Fixa (ou solta) a conversa no topo da lista */
  agentPin(sessionId: string, pinned: boolean): Promise<void>
  /** Renomeia a conversa (vazio volta ao título automático) */
  agentSetTitle(uid: string, title: string): Promise<string>
  /** Escolhe ou remove o ícone desta conversa */
  agentSetIcon(uid: string, icon: string | null): Promise<void>
  /** Troca a pasta da conversa (só antes da primeira mensagem); devolve a informação atualizada */
  agentSetCwd(uid: string, cwd: string): Promise<AgentWindowInfo>
  /** Repositórios recentes, para a janela do agente trocar de pasta */
  agentProjects(): Promise<string[]>
  /** Diálogo para escolher outra pasta; null se cancelado */
  agentPickCwd(uid: string): Promise<string | null>
  /** Define os outros repositórios do espaço de trabalho da conversa (pode mudar a qualquer momento) */
  agentSetExtraDirs(uid: string, dirs: string[]): Promise<AgentWindowInfo>
  /** Traz para frente a janela da conversa; false se ela não foi aberta pelo Ovseer */
  agentFocus(sessionId: string): Promise<boolean>
  /** Ids das sessões com janela aberta no Ovseer */
  agentWindows(): Promise<string[]>
  /** Move e redimensiona a janela do agente para a área do grid, na tela onde ela está */
  agentPlace(uid: string, p: GridPlacement): Promise<WindowBounds>
  /** O grid mudou de tamanho: reencaixa no novo as janelas de agente da tela onde esta janela está */
  /** uid vazio: a tela da janela que chama (gerenciador) */
  agentRegrid(uid: string, from: GridSize, to: GridSize, displayId?: number): Promise<void>
  /** Células do grid já cobertas por janelas de agente, na tela onde esta janela está */
  agentGridCells(uid: string, grid: GridSize, displayId?: number): Promise<GridCell[]>
  /** Monitores ligados, para o gerenciador escolher onde organizar as janelas */
  agentDisplays(): Promise<DisplayInfo[]>
  knownModels(): Promise<KnownModels>
  /** Consumo das assinaturas (Claude pelo endpoint da conta; Codex pelos registros locais). `force` ignora o cache. */
  usage(force?: boolean): Promise<UsageInfo>
  /** Há versão nova de claude, codex ou agy? (consulta a cada 6 h; `force` consulta de novo) */
  cliUpdates(force?: boolean): Promise<CliUpdates>
  /** Roda o `update` do próprio CLI; devolve a situação depois dele */
  cliUpdate(id: CliUpdateProvider): Promise<CliUpdateInfo | null>
  /** Instala o CLI pelo instalador oficial; devolve a situação depois dele */
  cliInstall(id: CliUpdateProvider): Promise<CliUpdateInfo | null>
  onAgentEvent(cb: (uid: string, ev: AgentChatEvent) => void): () => void
  onAgentWindows(cb: (sessionIds: string[]) => void): () => void
  /** A janela do agente informa a situação da conversa dela */
  agentReportStatus(uid: string, status: AgentStatus): void
  /** A janela do agente publica o seu resumo para o gerenciador de agentes */
  agentReportSnapshot(uid: string, snap: AgentSnapshot): void
  /** Resumos das janelas de agente abertas (gerenciador de agentes) */
  agentSnapshots(): Promise<AgentSnapshot[]>
  onAgentSnapshots(cb: (snaps: AgentSnapshot[]) => void): () => void
  /** Manda a janela do agente executar uma ação (responder, implementar o plano, tentar de novo) */
  agentAct(uid: string, action: AgentAction): Promise<void>
  /** Na janela do agente: ações vindas do gerenciador */
  onAgentAct(cb: (uid: string, action: AgentAction) => void): () => void
  /** Conceito visual do Modo Arquiteto: pede uma versão (pedido à parte da conversa, em qualquer IA), interrompe e salva o aprovado */
  designRun(uid: string, o: { provider: CliProvider; model: string; effort: AgentEffort; prompt: string; attachments?: AgentAttachment[] }): Promise<void>
  designCancel(uid: string): Promise<void>
  /** Janela de design (uma tela à parte): abrir; a conversa publica o estado e recebe os pedidos da janela */
  designOpen(uid: string): Promise<void>
  designPush(uid: string, state: DesignWindowState): void
  designState(uid: string): Promise<DesignWindowState | null>
  designIsOpen(uid: string): Promise<boolean>
  designClose(uid: string): Promise<void>
  designAct(uid: string, action: DesignAction): Promise<void>
  onDesignState(cb: (uid: string, state: DesignWindowState) => void): () => void
  onDesignAct(cb: (uid: string, action: DesignAction) => void): () => void
  onDesignClosed(cb: (uid: string) => void): () => void
  designSave(uid: string, html: string, name: string): Promise<string>
  onDesignEvent(cb: (uid: string, ev: AgentChatEvent) => void): () => void
  /** A janela foi trazida para a frente pelo gerenciador ou pela lista de conversas: pisca a borda */
  onAgentFlash(cb: (uid: string) => void): () => void
  /** Traz a janela do agente para a frente (no modo orquestrador, mostra a conversa na área ao lado dos cartões) */
  agentShow(uid: string): Promise<void>
  /** Liga ou desliga o modo orquestrador (também pelo menu Exibir); devolve as configurações atualizadas */
  /** Modo orquestrador: onde fica a área da conversa na janela principal (em px da página); null quando ela não está à vista */
  orchestratorArea(area: WindowBounds | null): void
  /** Foto da conversa encaixada (data URL), para ficar no lugar dela enquanto algo cobre a área; null se não há */
  dockSnapshot(): Promise<string | null>
  /** Janela do agente: passou a ser mostrada dentro da janela principal (ou voltou a ser uma janela solta) */
  onAgentDocked(cb: (uid: string, docked: boolean) => void): () => void
  /** A janela está presa à principal agora (para a tela saber ao carregar) */
  agentDocked(uid: string): Promise<boolean>
  /** Fila de tarefas para os agentes em espera */
  queueList(): Promise<QueueTask[]>
  queueHistory(before?: string): Promise<{ tasks: QueueTask[]; nextCursor?: string }>
  queueAdd(task: { text: string; cwd?: string; extraDirs?: string[]; stage?: 'reasoning' | 'ready'; managed?: boolean; managerSessionId?: string; attachments?: AgentAttachment[]; config?: QueueTask['config'] }): Promise<QueueTask[]>
  /** Anexos do compositor do gerenciador, antes de escolher o agente */
  queuePickFiles(cwd?: string): Promise<AgentAttachment[]>
  queueKeepFile(path: string): Promise<AgentAttachment>
  queueSaveBlob(file: { name: string; type: string; data: ArrayBuffer }): Promise<AgentAttachment>
  /** A janela começou a executar um pedido do gerenciador */
  queueStarted(id: string, uid: string): Promise<void>
  /** A janela terminou o pedido; separa tarefas consecutivas da mesma conversa */
  queueFinished(id: string, uid: string, success: boolean): Promise<void>
  /** Encaminha uma tarefa da fila antiga pelo gerenciador */
  queueManage(id: string, cwd?: string, extraDirs?: string[]): Promise<QueueTask[]>
  /** Continua um pedido do gerenciador depois de escolher o projeto */
  queueChooseProject(id: string, cwd: string): Promise<QueueTask[]>
  queueRemove(id: string): Promise<QueueTask[]>
  /** Sobe ou desce uma tarefa na fila */
  queueMove(id: string, dir: -1 | 1): Promise<QueueTask[]>
  /** Uma tarefa que falhou volta para a fila */
  queueRetry(id: string): Promise<QueueTask[]>
  /** Observação numa tarefa em raciocínio (o agente revê a análise com ela) */
  queueComment(id: string, text: string): Promise<QueueTask[]>
  /** Move entre a fila de raciocínio e a de execução (só enquanto espera) */
  queueStage(id: string, stage: 'reasoning' | 'ready'): Promise<QueueTask[]>
  /** Refaz a análise de uma tarefa em raciocínio */
  queueAnalyze(id: string): Promise<QueueTask[]>
  queueClearFinished(): Promise<QueueTask[]>
  onQueueChange(cb: (tasks: QueueTask[]) => void): () => void
  /** Fecha janelas de agente */
  agentClose(uids: string[]): Promise<void>
  /** Esconde a janela do agente sem fechar (a conversa e o agente continuam) */
  agentHide(uid: string): Promise<void>
  /** Todas as janelas de agente: mostrar, esconder, (tirar do) segundo plano ou fechar */
  agentAll(action: 'show' | 'hide' | 'background' | 'foreground' | 'close'): Promise<void>
  /** Segundo plano: fechar a janela passa a só escondê-la, e o agente continua */
  agentBackground(uid: string, on: boolean): Promise<void>
  /** Reorganiza as janelas de agente no grid de cada tela, em ordem de leitura */
  agentArrange(): Promise<void>
  /** Coloca as janelas de agente nas áreas escolhidas do grid, uma por área, na tela da janela principal */
  agentArrangeInto(grid: GridSize, cells: { col: number; row: number; colSpan?: number; rowSpan?: number }[], displayId?: number): Promise<void>
  /** Resumo das conversas com agentes de hoje */
  agentDaySummary(): Promise<DaySummary>
  /** Situação das conversas com janela aberta, por id de sessão */
  agentStatuses(): Promise<Record<string, AgentStatus>>
  onAgentStatuses(cb: (statuses: Record<string, AgentStatus>) => void): () => void
  termCreate(cols: number, rows: number, spec: TerminalSpec): Promise<number>
  /** Abas locais com um comando ocupando o primeiro plano */
  termBusy(ids: number[]): Promise<number[]>
  pickSshKey(): Promise<string | null>
  /** Chaves privadas encontradas em ~/.ssh (só os caminhos) */
  listSshKeys(): Promise<string[]>
  sshImportConfig(): Promise<SshImportCandidate[]>
  sshImportCsv(text: string): Promise<SshImportCandidate[]>
  pickTextFile(): Promise<string | null>
  termWrite(id: number, data: string): void
  termResize(id: number, cols: number, rows: number): void
  termKill(id: number): Promise<void>
  /** Desacopla a aba: a sessão vai para uma janela própria (continua a mesma) */
  termDetach(id: number, meta: { title: string; spec: TerminalSpec; cwd?: string }): Promise<void>
  /** Esta janela passa a mostrar a sessão; devolve o que já passou */
  termAdopt(id: number, cols: number, rows: number): Promise<{ buffer: string; meta: { title: string; spec: TerminalSpec; cwd?: string } } | null>
  termMeta(id: number): Promise<{ title: string; spec: TerminalSpec; cwd?: string } | null>
  /** Da janela desacoplada: pede ao painel para adotar a sessão de volta */
  termReattach(id: number): Promise<boolean>
  /** No painel: uma sessão desacoplada quer voltar */
  onTermAttach(cb: (id: number, meta: { title: string; spec: TerminalSpec; cwd?: string }) => void): () => void
  onTermData(cb: (id: number, data: string) => void): () => void
  onTermExit(cb: (id: number, code: number) => void): () => void
  updateState(): Promise<UpdateState>
  updateCheck(): Promise<UpdateState>
  updateDownload(): Promise<void>
  /** Fecha o app e abre a versão nova */
  updateInstall(): Promise<void>
  onUpdate(cb: (s: UpdateState) => void): () => void
  platform: string
}
