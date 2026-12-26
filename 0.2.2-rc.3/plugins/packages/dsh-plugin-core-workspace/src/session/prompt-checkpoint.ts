import type {} from '@deepseek-ai/dsh-session-query'
import { addAbortListener } from 'node:events'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session, SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { sessionDurability } from './central-session-state.js'
import { isAcceptedInput } from './shutdown-queue.js'

type Receipt = { readonly sessionId: SessionId; readonly requestId: string; readonly offset: number; readonly generation: string }

export function unconfirmedPrompt(): RemoteError {
  return new RemoteError('gateway/internal', 'Session storage could not confirm this prompt. Reopen the conversation before sending it again.', {})
}

export function wakeAcceptedPrompt(agent: Agent, includeScheduled = false): void {
  if (agent.status !== 'idle') return
  // Stock resume closes interrupted turns. The tail keeps its identity and position when waking the idle queue.
  for (const target of ['next-turn', 'next-step'] as const) {
    const messages = target === 'next-turn' ? agent.inbox.nextTurn : agent.inbox.nextStep
    const last = messages.at(-1)
    if (last === undefined || !messages.some(message => isAcceptedInput(message)
      && (includeScheduled || message.source.kind !== 'schedule'))) continue
    if (agent.inbox.remove(last.id)) agent.send(last, target, true)
    return
  }
}

async function waitFor(operation: Promise<void>, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  let listener: ReturnType<typeof addAbortListener> | undefined
  try {
    const aborted = new Promise<never>((_, reject) => {
      listener = addAbortListener(signal, () => reject(signal.reason))
    })
    await Promise.race([operation, aborted])
  } finally { listener?.[Symbol.dispose]() }
}

function admittedSource(event: SessionEvent, requestId: string): 'user' | 'retry' | undefined {
  if (event.type !== 'agent/inbox/spliced' && event.type !== 'user/message') return
  const messages = event.type === 'agent/inbox/spliced' ? event.data.inserted : [event.data]
  for (const { source } of messages) {
    if ((source.kind === 'user' || source.kind === 'retry')
      && 'rpcId' in source && source.rpcId === requestId) return source.kind
  }
}

/** Keep stock queue receipts and reads behind the selected provider's durable log. */
export class PromptCheckpoints {
  private readonly receipts = new WeakMap<Session, Map<string, number>>()
  private readonly pending = new Map<SessionId, Promise<void>>()
  private readonly uncertain = new Map<SessionId, Receipt>()

  constructor(private readonly ctx: Context) {}

  async admit<T>(session: Session, requestId: string, accept: () => Promise<T>,
    admission?: { kind?: 'user' | 'retry' }): Promise<T> {
    const provider = sessionDurability(this.ctx.sessionPersistence)
    if (!provider?.available || this.pending.has(session.id)) throw unconfirmedPrompt()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    this.pending.set(session.id, gate)
    const receipts = this.receipts.get(session) ?? new Map<string, number>()
    this.receipts.set(session, receipts)
    let unlisten: (() => void) | undefined
    try {
      unlisten = this.ctx.on('session/event', (current, event) => {
        if (current !== session || receipts.has(requestId)) return
        const kind = admittedSource(event, requestId)
        if (kind !== undefined) {
          if (admission && event.type === 'agent/inbox/spliced') admission.kind = kind
          receipts.set(requestId, event.seq + 1)
        }
      }, { global: true })
      const previous = this.uncertain.get(session.id)
      if (previous !== undefined && previous.requestId !== requestId) {
        await this.confirm(previous)
        throw unconfirmedPrompt()
      }
      const result = await Promise.resolve().then(accept)
        .then(value => ({ ok: true as const, value }), cause => ({ ok: false as const, cause }))
      const offset = receipts.get(requestId) ?? (result.ok ? await this.lookupReceipt(session, requestId) : undefined)
      if (offset === undefined) {
        if (!result.ok) throw result.cause
        this.ctx.logger.warn('The native prompt returned without an observed or readable input receipt')
        throw unconfirmedPrompt()
      }
      receipts.set(requestId, offset)
      const receipt = { sessionId: session.id, requestId, offset, generation: provider.generation }
      this.uncertain.set(session.id, receipt)
      // The Host finishes an admitted operation even if its browser peer disconnects.
      // An error from flush may mean COMMIT succeeded and only its response was lost.
      try { await this.ctx.sessions.flush(session) } catch { /* Check committed storage below. */ }
      if (!await this.confirm(receipt)) {
        this.ctx.logger.warn('The selected Session persistence could not verify the prompt receipt')
        throw unconfirmedPrompt()
      }
      if (!result.ok) throw result.cause
      return result.value
    } finally {
      this.pending.delete(session.id)
      release()
      unlisten?.()
    }
  }

  async readable(sessionId: SessionId, signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted()
    let operation = this.pending.get(sessionId)
    while (operation !== undefined) {
      await waitFor(operation, signal)
      operation = this.pending.get(sessionId)
    }
    const uncertain = this.uncertain.get(sessionId)
    if (uncertain === undefined) return true
    const durable = await this.confirm(uncertain, signal)
    signal.throwIfAborted()
    return durable && !this.pending.has(sessionId) && !this.uncertain.has(sessionId)
  }

  private async confirm(receipt: Receipt, signal?: AbortSignal): Promise<boolean> {
    const { sessionId, offset, generation } = receipt
    const persistence = this.ctx.sessionPersistence
    const provider = sessionDurability(persistence)
    if (!provider?.available || provider.generation !== generation) return false
    try {
      const stored = await persistence.stat(sessionId, { signal })
      const current = sessionDurability(this.ctx.sessionPersistence)
      // Cordis supplies contextual service proxies. Compare the selected capability generation.
      if (!current?.available || current.generation !== generation || stored?.header.id !== sessionId
        || (stored.eventCount ?? -1) < offset) return false
      if (this.uncertain.get(sessionId) === receipt) this.uncertain.delete(sessionId)
      return true
    } catch { return false }
  }

  private async lookupReceipt(session: Session, requestId: string): Promise<number | undefined> {
    // A native idempotent retry after a Session reopen does not publish a new event.
    const log = await this.ctx.sessionQuery.readSession(session.id)
    const event = log.events.find(event => event.seq >= log.inheritedEventCount && admittedSource(event, requestId))
    return event === undefined ? undefined : event.seq + 1
  }
}
