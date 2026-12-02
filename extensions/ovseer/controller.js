const webUrl = (value) => {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Somente páginas HTTP e HTTPS são permitidas.')
  return url.href
}
const pageUrl = (value) => value === 'about:blank' ? value : webUrl(value)

const READ_ONLY_COMMANDS = new Set(['browser_snapshot', 'browser_take_screenshot', 'browser_console_messages', 'browser_network_requests'])

/** Estado e permissões pertencem à extensão, nunca à página visitada. */
/** Tempo que o ponteiro leva de um ponto ao outro: a transição de `.pointer` no CSS da faixa, com uma folga. */
const POINTER_TRAVEL_MS = 380

export class BrowserController {
  constructor(api, permission, onClick = null) {
    this.api = api
    this.permission = permission
    // Avisa o Ovseer de cada clique, com a posição na tela: é o que gera o zoom numa gravação de tela.
    this.onClick = onClick
    // Gravação de tela em andamento no Ovseer: o ponteiro do agente fica à vista entre uma ação e outra.
    this.recording = false
    // Última posição do ponteiro em cada aba, para ele reaparecer no mesmo lugar depois de uma navegação.
    this.points = new Map()
    this.sessions = new Map()
    this.owners = new Map()
    this.refs = new Map()
    this.logs = new Map()
    this.fileChoosers = new Map()
    this.serial = 0
    this.stopped = new Set()
  }

  async sync(infos) {
    for (const id of this.sessions.keys()) if (!infos.some((s) => s.id === id)) await this.stop(id, false)
    for (const id of this.stopped) if (!infos.some((s) => s.id === id)) this.stopped.delete(id)
    this.infos = infos
    for (const info of infos) {
      const session = this.sessions.get(info.id)
      if (info.state === 'stopped') this.stopped.add(info.id)
      if (session && (info.state === 'stopped' || session.epoch !== info.epoch)) await this.stop(info.id, false)
      else if (session) session.label = info.label
    }
  }

  session(id) {
    const info = this.infos?.find((s) => s.id === id)
    if (!info) throw new Error('Conversa encerrada. Atualize a extensão.')
    if (info.state === 'stopped' || this.stopped.has(id)) throw new Error('Controle interrompido. Clique em Retomar na extensão para continuar.')
    let session = this.sessions.get(id)
    if (!session) {
      session = { label: info.label, epoch: info.epoch, tabs: new Set(), current: null }
      this.sessions.set(id, session)
    }
    return session
  }

  async resume(id) {
    if (!this.infos?.some((s) => s.id === id)) throw new Error('Conversa encerrada.')
    const permission = await this.permission(id, true)
    const info = this.infos?.find((s) => s.id === id)
    if (info) { info.state = 'approved'; info.epoch = permission.epoch; this.stopped.delete(id) }
  }

  async attachTab(id, tabId) {
    const session = this.session(id)
    const tab = await this.api.tabs.get(tabId)
    pageUrl(tab.url)
    const owner = this.owners.get(tabId)
    if (owner && owner !== id) throw new Error('Esta aba já está sendo usada por outra conversa.')
    if (!owner) {
      try { await this.api.debugger.attach({ tabId }, '1.3') }
      catch (e) { if (!session.tabs.size) this.sessions.delete(id); throw e }
      if (this.sessions.get(id) !== session) {
        await this.api.debugger.detach({ tabId }).catch(() => {})
        throw new Error('Controle interrompido.')
      }
      this.owners.set(tabId, id)
      session.tabs.add(tabId)
      this.logs.set(tabId, { console: [], network: [] })
      try {
        await this.cdp(tabId, 'Page.enable')
        await this.cdp(tabId, 'Page.setInterceptFileChooserDialog', { enabled: true })
        await this.cdp(tabId, 'Runtime.enable')
        await this.cdp(tabId, 'Network.enable')
      } catch (e) { await this.stop(id, false); throw e }
    }
    session.current = tabId
    try {
      if (tab.url !== 'about:blank') await this.overlay(tabId, session.label, id)
      if (this.sessions.get(id) !== session) throw new Error('Controle interrompido.')
    } catch (e) { await this.stop(id, false); throw e }
  }

  async stop(id, notify = true) {
    if (notify) {
      this.stopped.add(id)
      const info = this.infos?.find((s) => s.id === id)
      if (info) info.state = 'stopped'
    }
    const session = this.sessions.get(id)
    this.sessions.delete(id) // revoga antes de aguardar qualquer operação assíncrona
    if (session) for (const tabId of session.tabs) {
      this.owners.delete(tabId)
      this.refs.delete(tabId)
      this.logs.delete(tabId)
      this.fileChoosers.delete(tabId)
      await this.api.scripting.executeScript({ target: { tabId }, func: () => document.getElementById('__ovseer_control__')?.remove() }).catch(() => {})
      await this.api.debugger.detach({ tabId }).catch(() => {})
    }
    if (notify) await this.permission(id, false)
  }

  async stopAll(notify = true) { for (const id of [...this.sessions.keys()]) await this.stop(id, notify) }

  removed(tabId) {
    const session = this.sessions.get(this.owners.get(tabId))
    this.owners.delete(tabId); this.refs.delete(tabId); this.logs.delete(tabId); this.fileChoosers.delete(tabId); this.points.delete(tabId)
    if (session) {
      session.tabs.delete(tabId)
      if (session.current === tabId) session.current = [...session.tabs][0] ?? null
    }
  }

  /** O Ovseer começou ou terminou uma gravação de tela: ao terminar, o ponteiro volta a sumir depois de cada ação. */
  async setRecording(on) {
    if (this.recording === on) return
    this.recording = on
    for (const tabId of this.owners.keys()) {
      await this.api.scripting.executeScript({ target: { tabId }, func: (on) => {
        const host = document.getElementById('__ovseer_control__')
        if (!host) return
        if (on) {
          host.style.setProperty('--ovseer-recording', '1')
          // A seta entra em cena já no início: no vídeo ela existe antes mesmo da primeira ação.
          if (host.style.getPropertyValue('--ovseer-pointer-visibility') !== 'visible') {
            host.style.setProperty('--ovseer-pointer-x', `${Math.round(innerWidth / 2)}px`)
            host.style.setProperty('--ovseer-pointer-y', `${Math.round(innerHeight / 2)}px`)
            host.style.setProperty('--ovseer-pointer-visibility', 'visible')
            host.style.setProperty('--ovseer-activity-visibility', 'hidden')
          }
        } else { host.style.removeProperty('--ovseer-recording'); host.dispatchEvent(new CustomEvent('__ovseer_pointer__')) }
      }, args: [on] }).catch(() => {})
    }
  }

  cdp(tabId, method, params = {}) { return this.api.debugger.sendCommand({ tabId }, method, params) }

  async overlay(tabId, label, session) {
    await this.api.scripting.executeScript({ target: { tabId }, func: (label, session, logoUrl, recording, point) => {
      document.getElementById('__ovseer_control__')?.remove()
      const host = document.createElement('div')
      host.id = '__ovseer_control__'
      host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:block'
      if (recording) {
        host.style.setProperty('--ovseer-recording', '1')
        // A página mudou no meio da gravação: o ponteiro continua onde estava (ou no centro, se ainda não agiu).
        const at = point ?? { x: Math.round(innerWidth / 2), y: Math.round(innerHeight / 2) }
        host.style.setProperty('--ovseer-pointer-x', `${at.x}px`)
        host.style.setProperty('--ovseer-pointer-y', `${at.y}px`)
        host.style.setProperty('--ovseer-pointer-visibility', 'visible')
        host.style.setProperty('--ovseer-activity-visibility', 'hidden')
      }
      const root = host.attachShadow({ mode: 'closed' })
      const style = document.createElement('style')
      style.textContent = `
        :host{color-scheme:dark}
        .frame{position:absolute;inset:0;border:2px solid #b779f5;border-radius:0 0 16px 16px;box-sizing:border-box;box-shadow:inset 0 0 26px #a855f76b,inset 0 0 8px #b779f580;pointer-events:none}
        .bar{position:absolute;top:0;left:50%;transform:translateX(-50%);max-width:85vw;display:flex;align-items:center;gap:10px;background:#793bc0;color:#fff;border:1px solid #b779f5;border-top:0;border-radius:0 0 14px 14px;padding:10px 14px;font:600 13px/1.4 system-ui;box-shadow:0 4px 18px #0004;pointer-events:auto}
        .logo{width:26px;height:26px;object-fit:contain;flex:none;filter:brightness(0) invert(1)}
        .label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        button{background:#ffffff1f;color:#fff;border:1px solid #ffffff4d;border-radius:6px;padding:5px 9px;font:600 12px system-ui;cursor:pointer}
        button:hover,button:focus-visible{background:#ffffff38}
        .pointer{position:absolute;top:0;left:0;width:0;height:0;pointer-events:none;visibility:var(--ovseer-pointer-visibility,hidden);transform:translate(var(--ovseer-pointer-x,0px),var(--ovseer-pointer-y,0px));transition:transform 360ms cubic-bezier(.4,0,.2,1);will-change:transform}
        .halo{position:absolute;left:-12px;top:-12px;width:24px;height:24px;box-sizing:border-box;border:2px solid #b779f580;border-radius:50%;background:#a855f71f;box-shadow:0 0 12px #a855f733}
        .arrow{position:absolute;left:-2px;top:-2px;width:22px;height:24px;overflow:visible;filter:drop-shadow(0 1px 2px #0006)}
        .click{position:absolute;left:var(--ovseer-click-x,0px);top:var(--ovseer-click-y,0px);width:0;height:0;pointer-events:none}
        .ring{position:absolute;left:-16px;top:-16px;width:32px;height:32px;box-sizing:border-box;border:3px solid #b779f5;border-radius:50%;background:#a855f72e;opacity:0}
        .activity{visibility:var(--ovseer-activity-visibility,inherit);position:absolute;left:min(12px,calc(100vw - var(--ovseer-pointer-x,0px) - 188px));top:min(18px,calc(100vh - var(--ovseer-pointer-y,0px) - 32px));box-sizing:border-box;width:max-content;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:10px;background:#793bc0;color:#fff;padding:4px 8px;box-shadow:0 2px 8px #0003;font:600 11px/1.4 system-ui}
        .activity::after{content:var(--ovseer-pointer-action,"Movendo mouse")}
        .typing{position:absolute;right:20px;bottom:20px;box-sizing:border-box;width:min(460px,calc(100vw - 40px));background:transparent;color:#b779f5;pointer-events:none;text-shadow:0 1px 2px #000,0 0 8px #000b;text-align:left}
        .typing[hidden]{display:none}
        .typing-title{margin-bottom:6px;font:700 11px/1.4 system-ui;letter-spacing:.06em;text-transform:uppercase}
        .typing-text{max-height:min(180px,25vh);overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere;font:600 14px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace}
      `
      const frame = document.createElement('div'); frame.className = 'frame'
      const bar = document.createElement('div'); bar.className = 'bar'
      const logo = document.createElement('img'); logo.className = 'logo'; logo.src = logoUrl; logo.alt = ''; logo.draggable = false
      const text = document.createElement('span'); text.className = 'label'; text.textContent = `Ovseer trabalhando · ${label}`
      const stop = document.createElement('button'); stop.textContent = 'Interromper'
      stop.addEventListener('click', (event) => { if (event.isTrusted) chrome.runtime.sendMessage({ type: 'stop', session }) })
      const pointer = document.createElement('div'); pointer.className = 'pointer'; pointer.setAttribute('aria-hidden', 'true')
      const halo = document.createElement('div'); halo.className = 'halo'
      const cursor = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      cursor.setAttribute('class', 'arrow'); cursor.setAttribute('viewBox', '-2 -2 22 24')
      const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      arrow.setAttribute('d', 'M0 0 L5.5 17 L9.2 10.2 L16.5 7.5 Z')
      arrow.setAttribute('fill', '#b779f5'); arrow.setAttribute('stroke', '#fff'); arrow.setAttribute('stroke-width', '1.4'); arrow.setAttribute('stroke-linejoin', 'round')
      cursor.append(arrow)
      const activity = document.createElement('span'); activity.className = 'activity'
      pointer.append(halo, cursor, activity)
      let pointerTimer
      host.addEventListener('__ovseer_pointer__', () => {
        clearTimeout(pointerTimer)
        host.style.removeProperty('--ovseer-activity-visibility')
        pointerTimer = setTimeout(() => {
          // Numa gravação de tela a seta continua à vista entre uma ação e outra; só a etiqueta some.
          if (host.style.getPropertyValue('--ovseer-recording') === '1') { host.style.setProperty('--ovseer-activity-visibility', 'hidden'); return }
          host.style.setProperty('--ovseer-pointer-visibility', 'hidden')
          host.style.removeProperty('--ovseer-pointer-action')
        }, 1200)
      })
      // Um anel que se abre no ponto do clique: quem assiste vê onde o agente clicou.
      const click = document.createElement('div'); click.className = 'click'; click.setAttribute('aria-hidden', 'true')
      const ring = document.createElement('div'); ring.className = 'ring'
      click.append(ring)
      host.addEventListener('__ovseer_click__', () => {
        ring.animate?.([{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1.9)', opacity: 0 }], { duration: 560, easing: 'cubic-bezier(.2,.7,.3,1)' })
      })
      const typing = document.createElement('div'); typing.className = 'typing'; typing.hidden = true; typing.setAttribute('aria-hidden', 'true')
      const typingTitle = document.createElement('div'); typingTitle.className = 'typing-title'
      const typingText = document.createElement('div'); typingText.className = 'typing-text'
      typing.append(typingTitle, typingText)
      let typingTimer, typingTarget
      host.addEventListener('__ovseer_typing__', (event) => {
        const { text, title, append } = event.detail
        const target = document.activeElement
        const sameTarget = !typing.hidden && typingTarget === target
        if (title === 'Tecla' && sameTarget && typingTitle.textContent.startsWith('Digitando')) {
          typingTitle.textContent = `Digitando · ${text}`
        } else {
          const previous = append && sameTarget && typingTitle.textContent === title ? typingText.textContent : ''
          const value = previous + text
          typingText.textContent = value.length > 1200 ? `…${value.slice(-1200)}` : value
          typingTitle.textContent = title
        }
        typingTarget = target
        typing.hidden = false
        typingText.scrollTop = typingText.scrollHeight
        clearTimeout(typingTimer)
        typingTimer = setTimeout(() => { typing.hidden = true; typingText.textContent = ''; typingTarget = null }, 5000)
      })
      bar.append(logo, text, stop); root.append(style, frame, bar, click, pointer, typing); document.documentElement.append(host)
    }, args: [label, session, this.api.runtime.getURL('logo.png'), this.recording, this.points.get(tabId) ?? null] })
  }

  event(source, method, params) {
    const logs = this.logs.get(source.tabId)
    if (!logs) return
    if (method === 'Page.frameNavigated') { this.refs.delete(source.tabId); this.fileChoosers.delete(source.tabId) }
    if (method === 'Page.fileChooserOpened') this.fileChoosers.set(source.tabId, params)
    if (method === 'Runtime.consoleAPICalled') logs.console.push({ type: params.type, text: params.args.map((a) => a.value ?? a.description ?? '').join(' ') })
    if (method === 'Runtime.exceptionThrown') logs.console.push({ type: 'error', text: params.exceptionDetails.exception?.description ?? params.exceptionDetails.text })
    if (method === 'Network.requestWillBeSent') logs.network.push({ id: params.requestId, method: params.request.method, url: params.request.url })
    if (method === 'Network.responseReceived') {
      const item = logs.network.findLast((r) => r.id === params.requestId)
      if (item) item.status = params.response.status
    }
    logs.console = logs.console.slice(-200); logs.network = logs.network.slice(-300)
  }

  async snapshot(tabId, valid) {
    const { nodes } = await this.cdp(tabId, 'Accessibility.getFullAXTree')
    valid()
    const tab = await this.api.tabs.get(tabId)
    const refs = new Map()
    const generation = ++this.serial
    const lines = []
    let length = 0
    for (const node of nodes) {
      if (node.ignored) continue
      let ref = ''
      if (node.backendDOMNodeId) { ref = `e${generation}-${node.backendDOMNodeId}`; refs.set(ref, node.backendDOMNodeId) }
      const props = node.properties?.filter((p) => ['checked', 'selected', 'disabled', 'expanded', 'required'].includes(p.name)).map((p) => `${p.name}=${p.value.value}`).join(' ')
      lines.push(`${ref ? `[${ref}] ` : ''}${node.role?.value ?? ''} ${JSON.stringify(node.name?.value ?? '')}${node.value ? ` value=${JSON.stringify(node.value.value)}` : ''}${props ? ` (${props})` : ''}`)
      length += lines[lines.length - 1].length + 1
      if (length > 80_000) { lines.push('… captura truncada'); break }
    }
    valid()
    this.refs.set(tabId, refs)
    return `Aba ${tabId}: ${tab.title}\nURL: ${tab.url}\n${lines.join('\n')}${this.fileChooserHint(tabId)}`
  }

  fileChooserHint(tabId) {
    const chooser = this.fileChoosers.get(tabId)
    return chooser ? `\nSeletor de arquivos aberto (${chooser.mode === 'selectMultiple' ? 'múltiplos arquivos' : 'um arquivo'}). Use browser_file_upload com paths absolutos para selecionar os arquivos.` : ''
  }

  async uploadFiles(tabId, args, valid) {
    const chooser = this.fileChoosers.get(tabId)
    const backendNodeId = args.ref === undefined ? chooser?.backendNodeId : this.refs.get(tabId)?.get(args.ref)
    if (!backendNodeId) {
      if (args.ref !== undefined) throw new Error('Referência expirada ou desconhecida. Execute browser_snapshot novamente.')
      throw new Error('Nenhum seletor de input type=file disponível. Clique no botão de upload ou informe a referência do campo de arquivo.')
    }
    const { node } = await this.cdp(tabId, 'DOM.describeNode', { backendNodeId })
    const attributes = new Map()
    for (let i = 0; i < (node.attributes?.length ?? 0); i += 2) attributes.set(node.attributes[i], node.attributes[i + 1])
    if (node.nodeName !== 'INPUT' || attributes.get('type')?.toLowerCase() !== 'file') throw new Error('A referência deve apontar para um input type=file.')
    if (attributes.has('disabled')) throw new Error('O campo de arquivo está desabilitado.')
    if (attributes.has('webkitdirectory')) throw new Error('Este seletor exige uma pasta; informe um campo de upload de arquivos.')
    if (args.paths.length > 1 && !attributes.has('multiple')) throw new Error('Este campo aceita apenas um arquivo.')
    valid(); await this.indicate(tabId, 'Selecionando arquivos')
    valid()
    if (args.ref === undefined ? this.fileChoosers.get(tabId) !== chooser : this.refs.get(tabId)?.get(args.ref) !== backendNodeId) throw new Error('Campo de arquivo expirado. Execute browser_snapshot e abra o seletor novamente.')
    await this.cdp(tabId, 'DOM.setFileInputFiles', { backendNodeId, files: args.paths })
    if (this.fileChoosers.get(tabId) === chooser && chooser?.backendNodeId === backendNodeId) this.fileChoosers.delete(tabId)
  }

  async element(tabId, ref, functionDeclaration, args = []) {
    const backendNodeId = this.refs.get(tabId)?.get(ref)
    if (!backendNodeId) throw new Error('Referência expirada ou desconhecida. Execute browser_snapshot novamente.')
    const { object } = await this.cdp(tabId, 'DOM.resolveNode', { backendNodeId })
    try {
      const result = await this.cdp(tabId, 'Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration, arguments: args.map((value) => ({ value })), returnByValue: true, awaitPromise: true })
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
      return result.result.value
    } finally { await this.cdp(tabId, 'Runtime.releaseObject', { objectId: object.objectId }).catch(() => {}) }
  }

  async point(tabId, ref) {
    // Uma referência pode ser um nó de texto (StaticText da captura): vale o elemento que o contém.
    return this.element(tabId, ref, 'function() { const el=this.nodeType===1?this:this.parentElement; if(!el) throw new Error("Elemento não visível."); el.scrollIntoView({block:"center",inline:"center"}); const r=(this.nodeType===1?this:(this.getBoundingClientRect?this:el)).getBoundingClientRect(); if(!r.width||!r.height) throw new Error("Elemento não visível."); return {x:r.x+r.width/2,y:r.y+r.height/2}; }')
  }

  async focusField(tabId, ref, contentEditable = false) {
    return this.element(tabId, ref, 'function(contentEditable){this.focus();if(this.select)this.select();else if(contentEditable&&this.isContentEditable){getSelection().selectAllChildren(this);}else throw new Error("Campo não editável.");const r=this.getBoundingClientRect();return {point:r.width&&r.height?{x:r.x+r.width/2,y:r.y+r.height/2}:null,sensitive:this.type==="password"||["current-password","new-password","one-time-code"].includes(this.autocomplete)};}', [contentEditable])
  }

  async click(tabId, ref, button = 'left', doubleClick = false) {
    const point = await this.point(tabId, ref)
    await this.movePointer(tabId, point, doubleClick ? 'Clicando duas vezes' : 'Clicando')
    // Numa gravação, o clique espera o ponteiro chegar: no vídeo a página reage depois de a seta parar ali.
    if (this.recording) await new Promise((resolve) => setTimeout(resolve, POINTER_TRAVEL_MS))
    await this.pulse(tabId, point)
    for (let count = 1; count <= (doubleClick ? 2 : 1); count++) {
      await this.cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button, clickCount: count })
      await this.cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button, clickCount: count })
    }
    if (this.onClick) void this.screenPoint(tabId, point).then((screen) => this.onClick(screen)).catch(() => {})
  }

  /**
   * Onde um ponto da página fica na tela, em pontos, com a origem no canto superior esquerdo da tela principal.
   * A página ocupa a parte de baixo da janela a partir da borda esquerda; abas, barra de endereço e avisos ficam acima.
   */
  async screenPoint(tabId, point) {
    const tab = await this.api.tabs.get(tabId)
    const [win, zoom, view] = await Promise.all([
      this.api.windows.get(tab.windowId), this.api.tabs.getZoom(tabId),
      this.cdp(tabId, 'Runtime.evaluate', { expression: 'innerHeight', returnByValue: true })
    ])
    const screen = { x: win.left + point.x * zoom, y: win.top + win.height - view.result.value * zoom + point.y * zoom }
    if (!Number.isFinite(screen.x) || !Number.isFinite(screen.y)) throw new Error('Posição do clique desconhecida.')
    return screen
  }

  /** Mostra o efeito de clique no ponto da página. */
  async pulse(tabId, point) {
    await this.api.scripting.executeScript({ target: { tabId }, func: (point) => {
      const host = document.getElementById('__ovseer_control__')
      if (!host) return
      host.style.setProperty('--ovseer-click-x', `${point.x}px`)
      host.style.setProperty('--ovseer-click-y', `${point.y}px`)
      host.dispatchEvent(new CustomEvent('__ovseer_click__'))
    }, args: [point] }).catch(() => {}) // O efeito visual não deve impedir o clique.
  }

  async movePointer(tabId, point, action = 'Movendo mouse') {
    await this.cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
    await this.indicate(tabId, action, point)
  }

  async indicate(tabId, action, point = null) {
    if (point) this.points.set(tabId, point)
    await this.api.scripting.executeScript({ target: { tabId }, func: (action, point) => {
      const host = document.getElementById('__ovseer_control__')
      if (!host) return
      host.style.setProperty('--ovseer-pointer-action', JSON.stringify(action))
      if (!point && host.style.getPropertyValue('--ovseer-pointer-visibility') !== 'visible') {
        const element = document.activeElement, rect = element?.getBoundingClientRect()
        if (element && !['BODY', 'HTML'].includes(element.tagName) && rect?.width && rect.height) point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
      }
      if (point) {
        host.style.setProperty('--ovseer-pointer-x', `${point.x}px`)
        host.style.setProperty('--ovseer-pointer-y', `${point.y}px`)
        host.style.setProperty('--ovseer-pointer-visibility', 'visible')
      }
      host.dispatchEvent(new CustomEvent('__ovseer_pointer__'))
    }, args: [action, point] }).catch(() => {}) // O indicador visual não deve impedir a ação na página.
  }

  async showTyping(tabId, text, sensitive = null, title = 'Digitando', append = false) {
    if (sensitive === null) {
      try {
        const result = await this.cdp(tabId, 'Runtime.evaluate', {
          expression: '(() => {let e=document.activeElement;while(e){if(e.shadowRoot?.activeElement){e=e.shadowRoot.activeElement;continue;}if(e.tagName==="IFRAME"){try{e=e.contentDocument?.activeElement;if(!e)return true;continue;}catch{return true;}}return e.type==="password"||["current-password","new-password","one-time-code"].includes(e.autocomplete);}return true;})()',
          returnByValue: true
        })
        sensitive = result.result?.value !== false
      } catch { sensitive = true }
    }
    const preview = sensitive ? '••••••••' : String(text)
    await this.api.scripting.executeScript({ target: { tabId }, func: (text, title, append) => {
      document.getElementById('__ovseer_control__')?.dispatchEvent(new CustomEvent('__ovseer_typing__', { detail: { text, title, append } }))
    }, args: [preview, title, append && !sensitive] }).catch(() => {})
  }

  async key(tabId, input) {
    const parts = input.split('+'), name = parts.pop()
    let modifiers = 0
    for (const part of parts) modifiers |= { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Shift: 8 }[part] ?? 0
    const codes = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, PageUp: 33, PageDown: 34, Space: 32 }
    const key = name === 'Space' ? ' ' : name
    const code = codes[name] ?? (name.length === 1 ? name.toUpperCase().charCodeAt(0) : 0)
    if (!code) throw new Error('Tecla não suportada.')
    await this.indicate(tabId, 'Pressionando tecla')
    if (!modifiers && key.length === 1) await this.showTyping(tabId, key, null, 'Digitando', true)
    else await this.showTyping(tabId, input, false, 'Tecla')
    const text = !modifiers && key.length === 1 ? key : name === 'Enter' ? '\r' : undefined
    await this.cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyDown', key, windowsVirtualKeyCode: code, modifiers, ...(text ? { text } : {}) })
    await this.cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: code, modifiers })
  }

  async execute(command) {
    const remaining = Math.min(30_000, command.deadline - Date.now())
    if (remaining <= 0) throw new Error('Comando expirado.')
    const cancellation = new AbortController()
    const readOnly = READ_ONLY_COMMANDS.has(command.name) || (command.name === 'browser_tabs' && command.args?.action === 'list')
    let timer
    try {
      return await Promise.race([
        this.perform(command, cancellation.signal),
        new Promise((_, reject) => { timer = setTimeout(() => {
          const error = new Error(readOnly
            ? 'A consulta expirou. Tente consultar a mesma aba novamente.'
            : 'A página não respondeu a tempo. O controle foi interrompido; clique em Retomar na extensão para continuar.')
          cancellation.abort(error)
          if (!readOnly) void this.stop(command.session).catch(() => {})
          reject(error)
        }, remaining) })
      ])
    } finally { clearTimeout(timer) }
  }

  async perform(command, signal) {
    if (Date.now() > command.deadline) throw new Error('Comando expirado.')
    const session = this.session(command.session)
    if (command.epoch !== session.epoch) throw new Error('Comando de uma autorização anterior. Solicite novamente.')
    const a = command.args ?? {}, name = command.name
    const valid = () => {
      signal.throwIfAborted()
      if (this.sessions.get(command.session) !== session) throw new Error('Controle interrompido pelo usuário.')
      if (command.epoch !== session.epoch || Date.now() > command.deadline) throw new Error('Comando expirado ou autorização revogada.')
    }
    if (name === 'browser_tabs') {
      if (a.action === 'list') return (await this.api.tabs.query({})).filter((t) => t.url === 'about:blank' || /^https?:/.test(t.url)).map((t) => ({ tabId: t.id, title: t.title, url: t.url, owned: session.tabs.has(t.id), inUseByOtherConversation: this.owners.has(t.id) && this.owners.get(t.id) !== command.session, current: session.current === t.id }))
      if (a.action === 'new') {
        return this.openTab(command.session, a.url ? webUrl(a.url) : 'about:blank', valid, a.newWindow === true)
      }
      if (!Number.isInteger(a.tabId)) throw new Error('Informe o tabId real retornado por browser_tabs.')
      if (this.owners.has(a.tabId) && this.owners.get(a.tabId) !== command.session) throw new Error('Esta aba já está sendo usada por outra conversa.')
      if (!session.tabs.has(a.tabId)) {
        if (a.action !== 'select') throw new Error('Selecione a aba antes de fechá-la.')
        await this.attachTab(command.session, a.tabId)
        valid()
      }
      if (a.action === 'close') { await this.api.tabs.remove(a.tabId); this.removed(a.tabId); return 'Aba fechada.' }
      if (a.action !== 'select') throw new Error('Ação de aba inválida.')
      session.current = a.tabId
      await this.api.tabs.update(a.tabId, { active: true })
      valid()
      return this.snapshot(a.tabId, valid)
    }
    if (name === 'browser_navigate' && !session.tabs.size) {
      await this.openTab(command.session, webUrl(a.url), valid)
      return this.snapshot(session.current, valid)
    }
    const tabId = session.current
    if (!session.tabs.has(tabId) || this.owners.get(tabId) !== command.session) throw new Error('Abra uma aba com browser_navigate ou browser_tabs (action new).')
    const tab = await this.api.tabs.get(tabId)
    pageUrl(tab.url)
    valid()
    if (name === 'browser_snapshot') return this.snapshot(tabId, valid)
    if (name === 'browser_navigate') { await this.navigate(tabId, webUrl(a.url), valid); return this.snapshot(tabId, valid) }
    if (name === 'browser_navigate_back') {
      const history = await this.cdp(tabId, 'Page.getNavigationHistory')
      const entry = history.entries[history.currentIndex - 1]
      if (!entry) throw new Error('Não há página anterior.')
      webUrl(entry.url)
      await this.cdp(tabId, 'Page.navigateToHistoryEntry', { entryId: entry.id }); this.refs.delete(tabId); this.fileChoosers.delete(tabId)
      return 'Navegação iniciada. Execute browser_snapshot novamente.'
    }
    if (name === 'browser_click') await this.click(tabId, a.ref, a.button, a.doubleClick)
    else if (name === 'browser_hover') await this.movePointer(tabId, await this.point(tabId, a.ref))
    else if (name === 'browser_type') {
      const target = await this.focusField(tabId, a.ref, true)
      valid(); await this.indicate(tabId, 'Digitando', target.point)
      valid(); await this.showTyping(tabId, a.text, target.sensitive !== false)
      valid(); await this.cdp(tabId, 'Input.insertText', { text: a.text })
      if (a.submit) { valid(); await this.key(tabId, 'Enter') }
    } else if (name === 'browser_file_upload') await this.uploadFiles(tabId, a, valid)
    else if (name === 'browser_fill_form') {
      for (const field of a.fields) {
        valid()
        if (field.type === 'checkbox') {
          if (!['true', 'false'].includes(field.value)) throw new Error('Checkbox exige true ou false.')
          const checked = await this.element(tabId, field.ref, 'function(){return this.checked;}')
          if (checked !== (field.value === 'true')) { valid(); await this.click(tabId, field.ref) }
        } else if (field.type === 'combobox') await this.select(tabId, field.ref, [field.value])
        else {
          const target = await this.focusField(tabId, field.ref)
          valid(); await this.indicate(tabId, 'Preenchendo campo', target.point)
          valid(); await this.showTyping(tabId, field.value, target.sensitive !== false)
          valid(); await this.cdp(tabId, 'Input.insertText', { text: field.value })
        }
      }
    } else if (name === 'browser_select_option') await this.select(tabId, a.ref, a.values)
    else if (name === 'browser_press_key') await this.key(tabId, a.key)
    else if (name === 'browser_scroll') {
      await this.indicate(tabId, 'Rolando página')
      valid(); await this.cdp(tabId, 'Runtime.evaluate', { expression: `window.scrollBy(${Number(a.x) || 0},${Number(a.y) || 0})` })
    } else if (name === 'browser_evaluate') {
      const result = await this.cdp(tabId, 'Runtime.evaluate', { expression: `(${a.function})()`, returnByValue: true, awaitPromise: true })
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
      return result.result.value ?? result.result.description ?? null
    } else if (name === 'browser_take_screenshot') return (await this.cdp(tabId, 'Page.captureScreenshot', { format: 'png' })).data
    else if (name === 'browser_handle_dialog') { await this.cdp(tabId, 'Page.handleJavaScriptDialog', { accept: a.accept, promptText: a.promptText }); return 'Diálogo tratado.' }
    else if (name === 'browser_console_messages') return this.logs.get(tabId)?.console ?? []
    else if (name === 'browser_network_requests') return this.logs.get(tabId)?.network ?? []
    else if (name === 'browser_close') { await this.api.tabs.remove(tabId); this.removed(tabId); return 'Aba fechada.' }
    else throw new Error('Ferramenta desconhecida.')
    valid()
    return `Ação concluída. Execute browser_snapshot para conferir o resultado.${this.fileChooserHint(tabId)}`
  }

  async openTab(id, url, valid, newWindow = false) {
    // Janela nova: a aba fica sozinha nela, e o usuário segue usando as abas dele sem interferir (gravação de tela).
    const tab = newWindow ? (await this.api.windows.create({ url: 'about:blank', focused: true })).tabs[0] : await this.api.tabs.create({ url: 'about:blank', active: true })
    try {
      valid()
      await this.attachTab(id, tab.id)
      valid()
      if (url !== 'about:blank') await this.navigate(tab.id, url, valid)
      valid()
      return { tabId: tab.id, url, ...(newWindow ? { newWindow: true } : {}) }
    } catch (e) { this.removed(tab.id); await this.api.tabs.remove(tab.id).catch(() => {}); throw e }
  }

  async navigate(tabId, url, valid) {
    const navigation = await this.cdp(tabId, 'Page.navigate', { url })
    if (navigation.errorText) throw new Error(navigation.errorText)
    this.refs.delete(tabId)
    this.fileChoosers.delete(tabId)
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
      valid()
      try {
        const result = await this.cdp(tabId, 'Runtime.evaluate', { expression: 'document.readyState', returnByValue: true })
        if (result.result?.value !== 'loading') break
      } catch { valid() }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    valid()
    const session = this.sessions.get(this.owners.get(tabId))
    if (session) await this.overlay(tabId, session.label, this.owners.get(tabId))
  }

  async select(tabId, ref, values) {
    const point = await this.element(tabId, ref, 'function(values){if(this.tagName!=="SELECT")throw new Error("Elemento não é select.");if(values.some(v=>!Array.from(this.options).some(o=>o.value===v)))throw new Error("Opção não encontrada.");for(const o of this.options)o.selected=values.includes(o.value);this.dispatchEvent(new Event("input",{bubbles:true}));this.dispatchEvent(new Event("change",{bubbles:true}));const r=this.getBoundingClientRect();return r.width&&r.height?{x:r.x+r.width/2,y:r.y+r.height/2}:null;}', [values])
    await this.indicate(tabId, 'Selecionando opção', point)
  }
}
