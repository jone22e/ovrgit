import type { SimulatorDebugProgress, SimulatorFrame } from '../shared/simulator'
import type { NarrationLanguage, RecordingFinished, RecordingState } from '../shared/recording'
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  AgentAction, AgentChatEvent, AgentSession, AgentSnapshot, AgentStatus, AuthEvent, AwsInstallProgress, AwsStatus, OvseerApi, QueueTask, ServiceState, Settings, TerminalSpec, UpdateState
} from '../shared/types'
import type { DesignAction, DesignWindowState } from '../shared/architect'

const api: OvseerApi = {
  simulatorList: () => ipcRenderer.invoke('simulator:list'),
  simulatorDebugProjects: (root) => ipcRenderer.invoke('simulator:debug-projects', root),
  simulatorCheckEnvironment: (roots, platform, id) => ipcRenderer.invoke('simulator:check-environment', roots, platform, id),
  simulatorDebugStart: (root, id) => ipcRenderer.invoke('simulator:debug-start', root, id),
  onSimulatorDebugProgress: (cb) => {
    const h = (_e: unknown, progress: SimulatorDebugProgress) => cb(progress)
    ipcRenderer.on('simulator:debug-progress', h)
    return () => ipcRenderer.off('simulator:debug-progress', h)
  },
  simulatorConnect: (id) => ipcRenderer.invoke('simulator:connect', id),
  simulatorDisconnect: () => ipcRenderer.invoke('simulator:disconnect'),
  simulatorStop: (id) => ipcRenderer.invoke('simulator:stop', id),
  simulatorInput: (input) => ipcRenderer.invoke('simulator:input', input),
  onSimulatorFrame: (cb) => {
    const h = (_e: unknown, frame: SimulatorFrame) => cb(frame)
    ipcRenderer.on('simulator:frame', h)
    return () => ipcRenderer.off('simulator:frame', h)
  },
  onSimulatorError: (cb) => {
    const h = (_e: unknown, error: { deviceId: string; message: string }) => cb(error)
    ipcRenderer.on('simulator:error', h)
    return () => ipcRenderer.off('simulator:error', h)
  },
  recordingAvailable: () => ipcRenderer.invoke('recording:available'),
  recordingState: () => ipcRenderer.invoke('recording:state'),
  recordingSources: (thumbnails) => ipcRenderer.invoke('recording:sources', thumbnails),
  recordingList: () => ipcRenderer.invoke('recording:list'),
  recordingStart: (options) => ipcRenderer.invoke('recording:start', options),
  recordingPause: () => ipcRenderer.invoke('recording:pause'),
  recordingResume: () => ipcRenderer.invoke('recording:resume'),
  recordingStop: () => ipcRenderer.invoke('recording:stop'),
  recordingExport: (id, options) => ipcRenderer.invoke('recording:export', id, options),
  recordingCancelExport: () => ipcRenderer.invoke('recording:cancelExport'),
  recordingDelete: (id) => ipcRenderer.invoke('recording:delete', id),
  recordingReveal: (id) => ipcRenderer.invoke('recording:reveal', id),
  recordingRevealFile: (file) => ipcRenderer.invoke('recording:revealFile', file),
  recordingOpenPermissionSettings: () => ipcRenderer.invoke('recording:openPermissionSettings'),
  recordingVoices: () => ipcRenderer.invoke('recording:voices'),
  recordingInstallVoice: (language, token) => ipcRenderer.invoke('recording:installVoice', language, token),
  onRecordingVoiceNeeded: (cb) => {
    const h = (_e: unknown, language: NarrationLanguage) => cb(language)
    ipcRenderer.on('recording:voiceNeeded', h)
    return () => ipcRenderer.off('recording:voiceNeeded', h)
  },
  onRecordingChanged: (cb) => {
    const h = (_e: unknown, state: RecordingState) => cb(state)
    ipcRenderer.on('recording:changed', h)
    return () => ipcRenderer.off('recording:changed', h)
  },
  onRecordingFinished: (cb) => {
    const h = (_e: unknown, event: RecordingFinished) => cb(event)
    ipcRenderer.on('recording:finished', h)
    return () => ipcRenderer.off('recording:finished', h)
  },
  onRecordingError: (cb) => {
    const h = (_e: unknown, message: string) => cb(message)
    ipcRenderer.on('recording:error', h)
    return () => ipcRenderer.off('recording:error', h)
  },
  voiceStatus: () => ipcRenderer.invoke('voice:status'),
  voiceInstall: (token) => ipcRenderer.invoke('voice:install', token),
  voiceTest: () => ipcRenderer.invoke('voice:test'),
  voiceSpeak: (uid, text) => ipcRenderer.invoke('voice:speak', uid, text),
  voiceCancel: (uid) => ipcRenderer.invoke('voice:cancel', uid),
  onVoiceProgress: (cb) => {
    const h = (_e: unknown, message: string) => cb(message)
    ipcRenderer.on('voice:progress', h)
    return () => ipcRenderer.off('voice:progress', h)
  },
  onVoiceQueue: (cb) => {
    const h = (_e: unknown, state: { uid: string; pending: number }) => cb(state)
    ipcRenderer.on('voice:queue', h)
    return () => ipcRenderer.off('voice:queue', h)
  },
  onVoicePhase: (cb) => {
    const h = (_e: unknown, state: { uid: string; phase: 'generating' | 'playing' | 'idle' }) => cb(state)
    ipcRenderer.on('voice:phase', h)
    return () => ipcRenderer.off('voice:phase', h)
  },
  onVoiceError: (cb) => {
    const h = (_e: unknown, state: { uid: string; message: string }) => cb(state)
    ipcRenderer.on('voice:error', h)
    return () => ipcRenderer.off('voice:error', h)
  },
  openProject: () => ipcRenderer.invoke('project:open'),
  loadProject: (p) => ipcRenderer.invoke('project:load', p),
  githubRepos: () => ipcRenderer.invoke('clone:repos'),
  cloneDefaults: () => ipcRenderer.invoke('clone:defaults'),
  pickFolder: (defaultPath) => ipcRenderer.invoke('dialog:pickFolder', defaultPath),
  cloneRepo: (url, parent, name) => ipcRenderer.invoke('clone:run', url, parent, name),
  cancelClone: () => ipcRenderer.invoke('clone:cancel'),
  onCloneProgress: (cb) => {
    const h = (_e: unknown, p: { phase: string; percent: number | null }) => cb(p)
    ipcRenderer.on('clone:progress', h)
    return () => ipcRenderer.off('clone:progress', h)
  },
  projectIcon: (p) => ipcRenderer.invoke('project:icon', p),
  status: () => ipcRenderer.invoke('git:status'),
  diff: (f) => ipcRenderer.invoke('git:diff', f),
  log: (limit) => ipcRenderer.invoke('git:log', limit),
  sourceFiles: () => ipcRenderer.invoke('src:list'),
  sourceResolvePath: (input) => ipcRenderer.invoke('src:resolvePath', input),
  readSource: (p) => ipcRenderer.invoke('src:read', p),
  readSourceImage: (p) => ipcRenderer.invoke('src:image', p),
  createSource: (p, content) => ipcRenderer.invoke('src:create', p, content),
  writeSource: (p, content, mtime) => ipcRenderer.invoke('src:write', p, content, mtime),
  discard: (files) => ipcRenderer.invoke('safe:discard', files),
  undoLastCommit: () => ipcRenderer.invoke('safe:undo'),
  editLastMessage: (msg) => ipcRenderer.invoke('safe:editMessage', msg),
  savedChanges: () => ipcRenderer.invoke('safe:list'),
  branches: () => ipcRenderer.invoke('branch:list'),
  pullRequest: () => ipcRenderer.invoke('pr:current'),
  quickCheck: (files) => ipcRenderer.invoke('assist:check', files),
  aiReview: (files) => ipcRenderer.invoke('assist:review', files),
  explainCommit: (hash) => ipcRenderer.invoke('assist:explain', hash),
  proposeResolution: (file) => ipcRenderer.invoke('assist:propose', file),
  applyResolution: (file, content) => ipcRenderer.invoke('assist:apply', file, content),
  deliveryReport: (plan, commits) => ipcRenderer.invoke('assist:delivery', plan, commits),
  draftPullRequest: (taskInfo) => ipcRenderer.invoke('pr:draft', taskInfo),
  createPullRequest: (input) => ipcRenderer.invoke('pr:create', input),
  mergePullRequest: (method) => ipcRenderer.invoke('pr:merge', method),
  switchBranch: (name, mode) => ipcRenderer.invoke('branch:switch', name, mode),
  createBranch: (name) => ipcRenderer.invoke('branch:create', name),
  cleanupCandidates: () => ipcRenderer.invoke('branch:cleanup'),
  deleteBranches: (names) => ipcRenderer.invoke('branch:delete', names),
  restoreSaved: (ref) => ipcRenderer.invoke('safe:restore', ref),
  dropSaved: (ref) => ipcRenderer.invoke('safe:drop', ref),
  analyze: (force, tasks) => ipcRenderer.invoke('ai:analyze', force, tasks),
  cancelAnalysis: () => ipcRenderer.invoke('ai:cancel'),
  commitMessage: (files) => ipcRenderer.invoke('ai:message', files),
  savedAnalysis: () => ipcRenderer.invoke('analysis:get'),
  saveAnalysis: (a) => ipcRenderer.invoke('analysis:save', a),
  clearAnalysis: () => ipcRenderer.invoke('analysis:clear'),
  resolveConflict: (file, choice) => ipcRenderer.invoke('git:resolve', file, choice),
  abortOperation: () => ipcRenderer.invoke('git:abort'),
  continueOperation: () => ipcRenderer.invoke('git:continue'),
  openInEditor: () => ipcRenderer.invoke('editor:open'),
  commit: (files, message) => ipcRenderer.invoke('git:commit', files, message),
  commitPartial: (full, partial, message) => ipcRenderer.invoke('git:commitPartial', full, partial, message),
  commitGroups: (groups) => ipcRenderer.invoke('git:commitGroups', groups),
  pull: (stash) => ipcRenderer.invoke('git:pull', stash),
  push: () => ipcRenderer.invoke('git:push'),
  publishInfo: () => ipcRenderer.invoke('git:publishInfo'),
  publishToUrl: (url) => ipcRenderer.invoke('git:publishUrl', url),
  publishToGitHub: (name, isPrivate) => ipcRenderer.invoke('git:publishGitHub', name, isPrivate),
  featurePreview: () => ipcRenderer.invoke('git:featurePreview'),
  createFeature: (name, prefix) => ipcRenderer.invoke('git:createFeature', name, prefix),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  filesInfo: (paths) => ipcRenderer.invoke('files:info', paths),
  fileOpen: (p) => ipcRenderer.invoke('files:open', p),
  fileReveal: (p) => ipcRenderer.invoke('files:reveal', p),
  copyImage: (dataUrl) => ipcRenderer.invoke('clipboard:writeImage', dataUrl),
  onCaptureImage: (cb) => {
    const h = (_e: unknown, dataUrl: string) => cb(dataUrl)
    ipcRenderer.on('capture:image', h)
    return () => ipcRenderer.off('capture:image', h)
  },
  captureDrag: () => ipcRenderer.send('capture:drag'),
  captureClose: () => ipcRenderer.send('capture:close'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  getSystemInterfaceLanguage: () => ipcRenderer.invoke('settings:systemInterfaceLanguage'),
  chromeExtensionSetup: () => ipcRenderer.invoke('chrome-extension:setup'),
  onChromeExtensionOutdated: (cb) => {
    const h = () => cb()
    ipcRenderer.on('chrome-extension:outdated', h)
    return () => ipcRenderer.off('chrome-extension:outdated', h)
  },
  chromeExtensionAcknowledge: (revision) => ipcRenderer.invoke('chrome-extension:acknowledge', revision),
  chromeExtensionCopyFolder: () => ipcRenderer.invoke('chrome-extension:copy-folder'),
  chromeExtensionPrepare: () => ipcRenderer.invoke('chrome-extension:prepare'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  onSettingsChanged: (cb) => {
    const h = (_e: unknown, s: Settings) => cb(s)
    ipcRenderer.on('settings:changed', h)
    return () => ipcRenderer.off('settings:changed', h)
  },
  listModels: () => ipcRenderer.invoke('ai:models'),
  detectProviders: () => ipcRenderer.invoke('ai:detect'),
  ollamaPull: (model) => ipcRenderer.invoke('ollama:pull', model),
  authStatus: (p) => ipcRenderer.invoke('auth:status', p),
  authLogin: (p) => ipcRenderer.invoke('auth:login', p),
  authSendCode: (code) => ipcRenderer.invoke('auth:code', code),
  authCancel: () => ipcRenderer.invoke('auth:cancel'),
  authLogout: (p) => ipcRenderer.invoke('auth:logout', p),
  onAuthEvent: (cb) => {
    const h = (_e: unknown, ev: AuthEvent) => cb(ev)
    ipcRenderer.on('auth:event', h)
    return () => ipcRenderer.off('auth:event', h)
  },
  onMenu: (cb) => {
    const h = (_e: unknown, action: string) => cb(action)
    ipcRenderer.on('menu', h)
    return () => ipcRenderer.off('menu', h)
  },
  termCreate: (cols, rows, spec) => ipcRenderer.invoke('term:create', cols, rows, spec),
  termBusy: (ids) => ipcRenderer.invoke('term:busy', ids),
  pickSshKey: () => ipcRenderer.invoke('ssh:pickKey'),
  listSshKeys: () => ipcRenderer.invoke('ssh:listKeys'),
  sshImportConfig: () => ipcRenderer.invoke('ssh:importConfig'),
  sshImportCsv: (text) => ipcRenderer.invoke('ssh:importCsv', text),
  pickTextFile: () => ipcRenderer.invoke('dialog:pickText'),
  termWrite: (id, data) => ipcRenderer.send('term:write', id, data),
  termResize: (id, cols, rows) => ipcRenderer.send('term:resize', id, cols, rows),
  termKill: (id) => ipcRenderer.invoke('term:kill', id),
  termDetach: (id, meta) => ipcRenderer.invoke('term:detach', id, meta),
  termAdopt: (id, cols, rows) => ipcRenderer.invoke('term:adopt', id, cols, rows),
  termMeta: (id) => ipcRenderer.invoke('term:meta', id),
  termReattach: (id) => ipcRenderer.invoke('term:reattach', id),
  onTermAttach: (cb) => {
    const h = (_e: unknown, id: number, meta: { title: string; spec: TerminalSpec; cwd?: string }) => cb(id, meta)
    ipcRenderer.on('term:attach', h)
    return () => ipcRenderer.off('term:attach', h)
  },
  onTermData: (cb) => {
    const h = (_e: unknown, id: number, data: string) => cb(id, data)
    ipcRenderer.on('term:data', h)
    return () => ipcRenderer.off('term:data', h)
  },
  onTermExit: (cb) => {
    const h = (_e: unknown, id: number, code: number) => cb(id, code)
    ipcRenderer.on('term:exit', h)
    return () => ipcRenderer.off('term:exit', h)
  },
  ovseerStatus: () => ipcRenderer.invoke('ovseer:status'),
  skillsList: () => ipcRenderer.invoke('skills:list'),
  skillRead: (id) => ipcRenderer.invoke('skills:read', id),
  skillCreate: (input) => ipcRenderer.invoke('skills:create', input),
  skillUpdate: (id, input, version) => ipcRenderer.invoke('skills:update', id, input, version),
  skillEnable: (id, enabled) => ipcRenderer.invoke('skills:enable', id, enabled),
  consciousnessList: () => ipcRenderer.invoke('consciousness:list'),
  consciousnessSave: (input) => ipcRenderer.invoke('consciousness:save', input),
  consciousnessDelete: (id) => ipcRenderer.invoke('consciousness:delete', id),
  ovseerLogin: () => ipcRenderer.invoke('ovseer:login'),
  ovseerCancelLogin: () => ipcRenderer.invoke('ovseer:cancelLogin'),
  ovseerLogout: () => ipcRenderer.invoke('ovseer:logout'),
  servicesStates: () => ipcRenderer.invoke('services:states'),
  servicesExport: (ids) => ipcRenderer.invoke('services:export', ids),
  servicesImportPick: () => ipcRenderer.invoke('services:importPick'),
  servicesImportResolve: (file, root, picked) => ipcRenderer.invoke('services:importResolve', file, root, picked),
  servicesImportLocate: (file, root) => ipcRenderer.invoke('services:importLocate', file, root),
  serviceStart: (id) => ipcRenderer.invoke('services:start', id),
  serviceStop: (id) => ipcRenderer.invoke('services:stop', id),
  serviceTerminateExternal: (id, pid) => ipcRenderer.invoke('services:terminateExternal', id, pid),
  serviceOpenWindow: (id) => ipcRenderer.invoke('services:openWindow', id),
  serviceReattach: (id) => ipcRenderer.invoke('services:reattach', id),
  onServiceAttachPanel: (cb) => {
    const h = (_e: unknown, id: string) => cb(id)
    ipcRenderer.on('services:attachPanel', h)
    return () => ipcRenderer.off('services:attachPanel', h)
  },
  onServicesChanged: (cb) => {
    const h = (_e: unknown, states: ServiceState[]) => cb(states)
    ipcRenderer.on('services:changed', h)
    return () => ipcRenderer.off('services:changed', h)
  },
  serviceAttach: (id, cols, rows) => ipcRenderer.invoke('services:attach', id, cols, rows),
  serviceWrite: (id, data) => ipcRenderer.send('services:write', id, data),
  serviceResize: (id, cols, rows) => ipcRenderer.send('services:resize', id, cols, rows),
  onServiceData: (cb) => {
    const h = (_e: unknown, id: string, data: string) => cb(id, data)
    ipcRenderer.on('services:data', h)
    return () => ipcRenderer.off('services:data', h)
  },
  deployManifest: (root) => ipcRenderer.invoke('deploy:manifest', root),
  deploySnapshot: (root) => ipcRenderer.invoke('deploy:snapshot', root),
  onDeployTestProgress: (cb) => {
    const h = (_e: unknown, progress: import('../shared/deploy').DeployTestProgress) => cb(progress)
    ipcRenderer.on('deploy:testProgress', h)
    return () => ipcRenderer.off('deploy:testProgress', h)
  },
  deployOverview: () => ipcRenderer.invoke('deploy:overview'),
  deployShared: () => ipcRenderer.invoke('deploy:shared'),
  deploySharedRefresh: () => ipcRenderer.invoke('deploy:sharedRefresh'),
  onDeployShared: (cb) => {
    const h = (_e: unknown, state: import('../shared/deploymentFeed').DeploymentFeed) => cb(state)
    ipcRenderer.on('deploy:sharedChanged', h)
    return () => ipcRenderer.off('deploy:sharedChanged', h)
  },
  deployStartConsole: (root) => ipcRenderer.invoke('deploy:startConsole', root),
  deployLock: (root) => ipcRenderer.invoke('deploy:lock', root),
  deployPlan: (root, typesenseFirst, target) => ipcRenderer.invoke('deploy:plan', root, typesenseFirst, target),
  deployRun: (root, planId, code) => ipcRenderer.invoke('deploy:run', root, planId, code),
  deployCancel: (root, operationId, tag) => ipcRenderer.invoke('deploy:cancel', root, operationId, tag),
  deployResume: (root, tag, code) => ipcRenderer.invoke('deploy:resume', root, tag, code),
  deployReleaseLock: (root, code) => ipcRenderer.invoke('deploy:releaseLock', root, code),
  deployAuthStatus: () => ipcRenderer.invoke('deployAuth:status'),
  deployAuthBegin: () => ipcRenderer.invoke('deployAuth:begin'),
  deployAuthConfirm: (code) => ipcRenderer.invoke('deployAuth:confirm', code),
  deployAuthDisable: (code) => ipcRenderer.invoke('deployAuth:disable', code),
  deployLog: (root, tag, phase) => ipcRenderer.invoke('deploy:log', root, tag, phase),
  deployOpenConsole: (root) => ipcRenderer.invoke('deploy:openConsole', root),
  awsStatus: () => ipcRenderer.invoke('aws:status'),
  awsInstall: () => ipcRenderer.invoke('aws:install'),
  onAwsInstallProgress: (cb) => {
    const h = (_e: unknown, p: AwsInstallProgress) => cb(p)
    ipcRenderer.on('aws:installProgress', h)
    return () => ipcRenderer.off('aws:installProgress', h)
  },
  awsLogin: (profile) => ipcRenderer.invoke('aws:login', profile),
  onAwsLoginOutput: (cb) => {
    const h = (_e: unknown, line: string) => cb(line)
    ipcRenderer.on('aws:loginOutput', h)
    return () => ipcRenderer.off('aws:loginOutput', h)
  },
  awsCancelLogin: () => ipcRenderer.invoke('aws:cancelLogin'),
  awsLogout: (profile) => ipcRenderer.invoke('aws:logout', profile),
  onAwsChanged: (cb) => {
    const h = (_e: unknown, s: AwsStatus) => cb(s)
    ipcRenderer.on('aws:changed', h)
    return () => ipcRenderer.off('aws:changed', h)
  },
  onAwsAlert: (cb) => {
    const h = (_e: unknown, a: { title: string; body: string }) => cb(a)
    ipcRenderer.on('aws:alert', h)
    return () => ipcRenderer.off('aws:alert', h)
  },
  ovseerTasks: (workspaceId) => ipcRenderer.invoke('ovseer:tasks', workspaceId),
  ovseerLink: (workspaceId, links) => ipcRenderer.invoke('ovseer:link', workspaceId, links),
  ovseerMembers: (workspaceId) => ipcRenderer.invoke('ovseer:members', workspaceId),
  ovseerCreateTask: (input) => ipcRenderer.invoke('ovseer:createTask', input),
  ovseerLive: (on) => ipcRenderer.invoke('ovseer:live', on),
  ovseerDelivery: (taskId) => ipcRenderer.invoke('ovseer:delivery', taskId),
  ovseerSubmitDelivery: (taskId, input) => ipcRenderer.invoke('ovseer:submitDelivery', taskId, input),
  ovseerTaskDetail: (id) => ipcRenderer.invoke('ovseer:task', id),
  ovseerSetStatus: (id, status, ack) => ipcRenderer.invoke('ovseer:setStatus', id, status, ack),
  ovseerAttachmentUrl: (id, index) => ipcRenderer.invoke('ovseer:attachmentUrl', id, index),
  ovseerApprovalAudioUrl: (id) => ipcRenderer.invoke('ovseer:approvalAudioUrl', id),
  ovseerComments: (id) => ipcRenderer.invoke('ovseer:comments', id),
  startTaskBranch: (key, title) => ipcRenderer.invoke('task:branch', key, title),
  ovseerUpload: (taskId, file, purpose) => ipcRenderer.invoke('ovseer:upload', taskId, file, purpose),
  requestMicrophone: () => ipcRenderer.invoke('media:microphone'),
  transcribeAudio: (wav, terms) => ipcRenderer.invoke('media:transcribe', wav, terms),
  onOvseerChange: (cb) => {
    const h = () => cb()
    ipcRenderer.on('ovseer:changed', h)
    return () => ipcRenderer.off('ovseer:changed', h)
  },
  onOvseerLive: (cb) => {
    const h = (_e: unknown, live: boolean) => cb(live)
    ipcRenderer.on('ovseer:liveState', h)
    return () => ipcRenderer.off('ovseer:liveState', h)
  },
  agents: () => ipcRenderer.invoke('agents:list'),
  projectsOverview: (roots) => ipcRenderer.invoke('projects:overview', roots),
  setWatchAgents: (on) => ipcRenderer.invoke('agents:enable', on),
  onAgents: (cb) => {
    const h = (_e: unknown, list: AgentSession[]) => cb(list)
    ipcRenderer.on('agents:update', h)
    return () => ipcRenderer.off('agents:update', h)
  },
  onAgentFinished: (cb) => {
    const h = (_e: unknown, s: AgentSession) => cb(s)
    ipcRenderer.on('agents:finished', h)
    return () => ipcRenderer.off('agents:finished', h)
  },
  onSourceOpen: (cb) => {
    const h = (_e: unknown, o: { root: string; path: string }) => cb(o)
    ipcRenderer.on('source:open', h)
    return () => ipcRenderer.off('source:open', h)
  },
  setWindowTheme: (background, symbols) => ipcRenderer.send('window:theme', background, symbols),
  windowDrag: (dx, dy, begin) => ipcRenderer.send('window:drag', dx, dy, !!begin),
  agentOpen: (opts) => ipcRenderer.invoke('agent:open', opts),
  agentInfo: (uid) => ipcRenderer.invoke('agent:info', uid),
  agentSetFast: (uid, on) => ipcRenderer.invoke('agent:setFast', uid, on),
  agentSubagent: (uid, id) => ipcRenderer.invoke('agent:subagent', uid, id),
  agentScheduleSummary: (uid) => ipcRenderer.invoke('agent:scheduleSummary', uid),
  onSchedulesChanged: (cb) => {
    const h = () => cb()
    ipcRenderer.on('schedules:changed', h)
    return () => ipcRenderer.off('schedules:changed', h)
  },
  agentSend: (uid, text, opts, attachments) => ipcRenderer.invoke('agent:send', uid, text, opts, attachments ?? []),
  agentCancel: (uid) => ipcRenderer.invoke('agent:cancel', uid),
  agentNewChat: (uid) => ipcRenderer.invoke('agent:new', uid),
  agentNewChatFrom: (uid, material) => ipcRenderer.invoke('agent:newFrom', uid, material),
  agentDropHandoff: (uid) => ipcRenderer.invoke('agent:dropHandoff', uid),
  agentImportConsciousness: (uid, id) => ipcRenderer.invoke('agent:importConsciousness', uid, id),
  agentBack: (uid) => ipcRenderer.invoke('agent:back', uid),
  agentSteer: (uid, text, attachments, opensTurn) => ipcRenderer.invoke('agent:steer', uid, text, attachments ?? [], opensTurn === true),
  agentPickFiles: (uid) => ipcRenderer.invoke('agent:pick', uid),
  agentHistory: (cwd) => ipcRenderer.invoke('agent:history', cwd),
  agentSaveTranscript: (uid, turns) => ipcRenderer.invoke('agent:saveTranscript', uid, turns),
  agentFileRepos: (uid, paths) => ipcRenderer.invoke('agent:fileRepos', uid, paths),
  agentOpenFile: (uid, p) => ipcRenderer.invoke('agent:openFile', uid, p),
  agentLoadTranscript: (sessionId) => ipcRenderer.invoke('agent:loadTranscript', sessionId),
  agentForget: (sessionId) => ipcRenderer.invoke('agent:forget', sessionId),
  agentPin: (sessionId, pinned) => ipcRenderer.invoke('agent:pin', sessionId, pinned),
  agentSetTitle: (uid, title) => ipcRenderer.invoke('agent:setTitle', uid, title),
  agentSetIcon: (uid, icon) => ipcRenderer.invoke('agent:setIcon', uid, icon),
  agentSetCwd: (uid, cwd) => ipcRenderer.invoke('agent:setCwd', uid, cwd),
  agentProjects: () => ipcRenderer.invoke('agent:projects'),
  agentPickCwd: (uid) => ipcRenderer.invoke('agent:pickCwd', uid),
  agentSetExtraDirs: (uid, dirs) => ipcRenderer.invoke('agent:setExtraDirs', uid, dirs),
  agentSaveBlob: (uid, file) => ipcRenderer.invoke('agent:blob', uid, file),
  agentKeepFile: (uid, path) => ipcRenderer.invoke('agent:keepFile', uid, path),
  agentImage: (path) => ipcRenderer.invoke('agent:image', path),
  filePath: (file) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  agentFocus: (sessionId) => ipcRenderer.invoke('agent:focus', sessionId),
  agentWindows: () => ipcRenderer.invoke('agent:windows'),
  agentPlace: (uid, p) => ipcRenderer.invoke('agent:place', uid, p),
  agentRegrid: (uid, from, to, displayId) => ipcRenderer.invoke('agent:regrid', uid, from, to, displayId),
  agentGridCells: (uid, grid, displayId) => ipcRenderer.invoke('agent:gridCells', uid, grid, displayId),
  agentDisplays: () => ipcRenderer.invoke('agent:displays'),
  knownModels: () => ipcRenderer.invoke('agents:models'),
  usage: (force) => ipcRenderer.invoke('usage:get', !!force),
  cliUpdates: (force) => ipcRenderer.invoke('cli:updates', !!force),
  cliUpdate: (id) => ipcRenderer.invoke('cli:update', id),
  cliInstall: (id) => ipcRenderer.invoke('cli:install', id),
  onAgentEvent: (cb) => {
    const h = (_e: unknown, uid: string, ev: AgentChatEvent) => cb(uid, ev)
    ipcRenderer.on('agent:event', h)
    return () => ipcRenderer.off('agent:event', h)
  },
  onAgentWindows: (cb) => {
    const h = (_e: unknown, ids: string[]) => cb(ids)
    ipcRenderer.on('agents:windows', h)
    return () => ipcRenderer.off('agents:windows', h)
  },
  updateState: () => ipcRenderer.invoke('update:state'),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  onUpdate: (cb) => {
    const h = (_e: unknown, s: UpdateState) => cb(s)
    ipcRenderer.on('update:changed', h)
    return () => ipcRenderer.off('update:changed', h)
  },
  agentReportStatus: (uid, status) => ipcRenderer.send('agent:status', uid, status),
  agentReportSnapshot: (uid, snap) => ipcRenderer.send('agent:snapshot', uid, snap),
  agentSnapshots: () => ipcRenderer.invoke('agent:snapshots'),
  onAgentSnapshots: (cb) => {
    const h = (_e: unknown, s: AgentSnapshot[]) => cb(s)
    ipcRenderer.on('agents:snapshots', h)
    return () => ipcRenderer.off('agents:snapshots', h)
  },
  agentAct: (uid, action) => ipcRenderer.invoke('agent:act', uid, action),
  onAgentAct: (cb) => {
    const h = (_e: unknown, uid: string, a: AgentAction) => cb(uid, a)
    ipcRenderer.on('agent:act', h)
    return () => ipcRenderer.off('agent:act', h)
  },
  onAgentFlash: (cb) => {
    const h = (_e: unknown, uid: string) => cb(uid)
    ipcRenderer.on('agent:flash', h)
    return () => ipcRenderer.off('agent:flash', h)
  },
  designRun: (uid, o) => ipcRenderer.invoke('design:run', uid, o),
  designCancel: (uid) => ipcRenderer.invoke('design:cancel', uid),
  designOpen: (uid) => ipcRenderer.invoke('design:open', uid),
  designPush: (uid, state) => ipcRenderer.send('design:push', uid, state),
  designState: (uid) => ipcRenderer.invoke('design:state', uid),
  designIsOpen: (uid) => ipcRenderer.invoke('design:isOpen', uid),
  designClose: (uid) => ipcRenderer.invoke('design:close', uid),
  designAct: (uid, action) => ipcRenderer.invoke('design:act', uid, action),
  onDesignState: (cb) => {
    const h = (_e: unknown, uid: string, st: DesignWindowState) => cb(uid, st)
    ipcRenderer.on('design:state', h)
    return () => ipcRenderer.off('design:state', h)
  },
  onDesignAct: (cb) => {
    const h = (_e: unknown, uid: string, a: DesignAction) => cb(uid, a)
    ipcRenderer.on('design:act', h)
    return () => ipcRenderer.off('design:act', h)
  },
  onDesignClosed: (cb) => {
    const h = (_e: unknown, uid: string) => cb(uid)
    ipcRenderer.on('design:closed', h)
    return () => ipcRenderer.off('design:closed', h)
  },
  designSave: (uid, html, name) => ipcRenderer.invoke('design:save', uid, html, name),
  onDesignEvent: (cb) => {
    const h = (_e: unknown, uid: string, ev: AgentChatEvent) => cb(uid, ev)
    ipcRenderer.on('agent:design', h)
    return () => ipcRenderer.off('agent:design', h)
  },
  agentShow: (uid) => ipcRenderer.invoke('agent:show', uid),
  orchestratorArea: (area) => ipcRenderer.send('orchestrator:area', area),
  dockSnapshot: () => ipcRenderer.invoke('orchestrator:snapshot'),
  agentDocked: (uid) => ipcRenderer.invoke('agent:docked', uid),
  queueList: () => ipcRenderer.invoke('queue:list'),
  queueHistory: (before) => ipcRenderer.invoke('queue:history', before),
  queueAdd: (task) => ipcRenderer.invoke('queue:add', task),
  queuePickFiles: (cwd) => ipcRenderer.invoke('queue:pick', cwd),
  queueKeepFile: (path) => ipcRenderer.invoke('queue:keepFile', path),
  queueSaveBlob: (file) => ipcRenderer.invoke('queue:blob', file),
  queueStarted: (id, uid) => ipcRenderer.invoke('queue:started', id, uid),
  queueFinished: (id, uid, success) => ipcRenderer.invoke('queue:finished', id, uid, success),
  queueManage: (id, cwd, extraDirs) => ipcRenderer.invoke('queue:manage', id, cwd, extraDirs),
  queueChooseProject: (id, cwd) => ipcRenderer.invoke('queue:chooseProject', id, cwd),
  queueRemove: (id) => ipcRenderer.invoke('queue:remove', id),
  queueMove: (id, dir) => ipcRenderer.invoke('queue:move', id, dir),
  queueRetry: (id) => ipcRenderer.invoke('queue:retry', id),
  queueComment: (id, text) => ipcRenderer.invoke('queue:comment', id, text),
  queueStage: (id, stage) => ipcRenderer.invoke('queue:stage', id, stage),
  queueAnalyze: (id) => ipcRenderer.invoke('queue:analyze', id),
  queueClearFinished: () => ipcRenderer.invoke('queue:clearFinished'),
  onQueueChange: (cb) => {
    const h = (_e: unknown, tasks: QueueTask[]) => cb(tasks)
    ipcRenderer.on('queue:changed', h)
    return () => ipcRenderer.off('queue:changed', h)
  },
  onAgentDocked: (cb) => {
    const h = (_e: unknown, uid: string, docked: boolean) => cb(uid, docked)
    ipcRenderer.on('agent:docked', h)
    return () => ipcRenderer.off('agent:docked', h)
  },
  agentClose: (uids) => ipcRenderer.invoke('agent:close', uids),
  agentHide: (uid) => ipcRenderer.invoke('agent:hide', uid),
  agentAll: (action) => ipcRenderer.invoke('agent:all', action),
  agentBackground: (uid, on) => ipcRenderer.invoke('agent:background', uid, on),
  agentArrange: () => ipcRenderer.invoke('agent:arrange'),
  agentArrangeInto: (grid, cells, displayId) => ipcRenderer.invoke('agent:arrangeInto', grid, cells, displayId),
  agentDaySummary: () => ipcRenderer.invoke('agent:daySummary'),
  agentStatuses: () => ipcRenderer.invoke('agent:statuses'),
  onAgentStatuses: (cb) => {
    const h = (_e: unknown, s: Record<string, AgentStatus>) => cb(s)
    ipcRenderer.on('agents:statuses', h)
    return () => ipcRenderer.off('agents:statuses', h)
  },
  platform: process.platform
}

contextBridge.exposeInMainWorld('ovseer', api)
