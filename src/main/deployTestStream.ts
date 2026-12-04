import type { DeployOperation, DeployRelease, DeployTestProgress } from '../shared/deploy'

interface Subscription {
  origin: string
  operationId: string
  tag: string
  after: number
  completed: number
  controller: AbortController
  retry?: ReturnType<typeof setTimeout>
}

/** Um canal de leitura por deploy em testes; cada resultado chega sem aguardar o polling. */
export class DeployTestStream {
  private subscriptions = new Map<string, Subscription>()
  constructor(private notify: (progress: DeployTestProgress) => void) {}

  follow(root: string, origin: string, operation: DeployOperation | null, release: DeployRelease | null) {
    if (!operation || release?.tag !== operation.release_tag || release.phases.tests?.status !== 'running') {
      this.stop(root)
      return
    }
    const previous = this.subscriptions.get(root)
    if (previous?.origin === origin && previous.operationId === operation.operation_id) return
    this.stop(root)
    const tests = release.phases.tests.result
    const subscription: Subscription = {
      origin, operationId: operation.operation_id, tag: release.tag,
      after: release.event_sequence ?? 0,
      completed: Number(tests?.passed ?? 0) + Number(tests?.failed ?? 0),
      controller: new AbortController()
    }
    this.subscriptions.set(root, subscription)
    void this.connect(root, subscription)
  }

  stop(root: string) {
    const subscription = this.subscriptions.get(root)
    if (!subscription) return
    this.subscriptions.delete(root)
    subscription.controller.abort()
    if (subscription.retry) clearTimeout(subscription.retry)
  }
  stopAll() { for (const root of this.subscriptions.keys()) this.stop(root) }

  private frame(root: string, subscription: Subscription, source: string) {
    const data = source.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')
    if (!data) return
    let event: { sequence?: number; type?: string; release_tag?: string; tests?: { total: number; passed: number; failed: number } }
    try { event = JSON.parse(data) } catch { return }
    if (!event || typeof event !== 'object') return
    if (event.release_tag !== subscription.tag || !Number.isSafeInteger(event.sequence) || event.sequence! <= subscription.after) return
    subscription.after = event.sequence!
    if (event.type !== 'test_result' || !event.tests) return
    const { total, passed, failed } = event.tests
    if (![total, passed, failed].every((value) => Number.isSafeInteger(value) && value >= 0)
      || total < passed + failed || passed + failed <= subscription.completed) return
    subscription.completed = passed + failed
    this.notify({ root, tag: subscription.tag, operationId: subscription.operationId, total, passed, failed })
  }

  private async connect(root: string, subscription: Subscription) {
    const current = () => this.subscriptions.get(root) === subscription
    const deadline = setTimeout(() => subscription.controller.abort(), 10000)
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    try {
      const url = new URL('/api/events', subscription.origin)
      url.searchParams.set('tag', subscription.tag)
      url.searchParams.set('after', String(subscription.after))
      const response = await fetch(url, { signal: subscription.controller.signal })
      clearTimeout(deadline)
      if (!response.ok || !response.body) throw new Error('Canal de testes indisponível')
      reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      while (current()) {
        const chunk = await reader.read()
        if (chunk.done || !current()) break
        buffer += decoder.decode(chunk.value, { stream: true })
        let boundary: RegExpExecArray | null
        while (current() && (boundary = /\r?\n\r?\n/.exec(buffer))) {
          this.frame(root, subscription, buffer.slice(0, boundary.index))
          buffer = buffer.slice(boundary.index + boundary[0].length)
        }
      }
    } catch { /* O polling continua disponível; o canal de leitura será reconectado. */ }
    finally {
      clearTimeout(deadline)
      await reader?.cancel().catch(() => {})
      if (current()) {
        subscription.retry = setTimeout(() => {
          subscription.controller = new AbortController()
          void this.connect(root, subscription)
        }, 2000)
        subscription.retry.unref()
      }
    }
  }
}
