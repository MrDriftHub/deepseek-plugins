import type { Context } from '@deepseek-ai/cordis'
import { clientRequestSchema, type ConnectionFetchHandler, type HostConnectionHandle, type PeerScope } from '@deepseek-ai/dsh-client-connection'
import { API_REMOTE_FORWARDED_EVENTS } from '@deepseek-ai/dsh-api-remotes'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { ReadableStream } from 'node:stream/web'
import {
  parseRemoteEventResult, REMOTE_EVENT_RESULT_ENDPOINT, REMOTE_EVENT_STREAM_ENDPOINT, REMOTE_EVENT_STREAM_PAYLOAD,
  type RemoteEventClientId, type RemoteEventDownlinkFrame, type RemoteEventEmitFrame,
  type RemoteEventId, type RemoteEventInvocationFrame,
} from '@deepseek-ai/dsh-api-gateway/stream-protocol'
import type {} from '@deepseek-ai/dsh-api-gateway/types'
import { HttpError } from './http.js'
import { authentication } from '../authentication.js'
import { sessionOwnership } from '../access/services.js'
import { accountEventsEndpoint } from '../access/roles.js'

export const nativeEventResultPath = '/api/' + REMOTE_EVENT_RESULT_ENDPOINT

interface Viewer {
  readonly peer: PeerScope
  readonly accountId: string
  readonly delivered: Set<RemoteEventId>
  send(frame: RemoteEventDownlinkFrame): void
  stop(): void
}

interface PendingInteraction {
  readonly accountId: string
  readonly frame: RemoteEventInvocationFrame
  settling: boolean
}

const scopedEvents: ReadonlySet<string> = new Set(API_REMOTE_FORWARDED_EVENTS
  .filter(entry => entry.mode === 'waterfall').map(entry => entry.event))
const scopedNotifications: ReadonlyMap<string, (args: readonly unknown[]) => unknown> = new Map([
  ['agent-preset/selected', args => args[0]],
  ['goal/activation-changed', args => {
    const value = args[0]
    return typeof value === 'object' && value !== null && 'sessionId' in value ? value.sessionId : undefined
  }],
])
const noUplink: AsyncIterable<never> = { async *[Symbol.asyncIterator]() {} }
const maxQueuedFrames = 128

function readEnvelope(value: unknown) {
  const envelope = clientRequestSchema.safeParse(value)
  if (!envelope.success) throw new HttpError('INVALID_INTERACTION_RESULT', 400)
  const { type, rpcId, method, payload } = envelope.data
  if (method !== REMOTE_EVENT_RESULT_ENDPOINT || typeof payload !== 'object' || payload === null
    || Object.keys(payload).length !== 1 || !Object.hasOwn(payload, 'args')) {
    throw new HttpError('INVALID_INTERACTION_RESULT', 400)
  }
  try { return { type, rpcId, method, result: parseRemoteEventResult((payload as { args: unknown }).args) } }
  catch { throw new HttpError('INVALID_INTERACTION_RESULT', 400) }
}

/** One in-process stock responder, with per-login delivery and per-session authorization. */
export class AccountInteractions extends TypertRemoteService {
  private readonly lifetime = new AbortController()
  private readonly viewers = new Map<RemoteEventClientId, Viewer>()
  private readonly pending = new Map<RemoteEventId, PendingInteraction>()
  private owner?: { peer: PeerScope; ready: Promise<RemoteEventClientId> }

  constructor(ctx: Context, private readonly connection: HostConnectionHandle) {
    super(ctx, 'accountInteractions')
    ctx.effect(() => () => this.lifetime.abort(), 'account interactions: cancel open streams')
    ctx.on('platform/session-ownership-changed', () => {
      for (const [eventId, event] of this.pending) {
        if (!this.owns(event)) this.cancel(eventId)
      }
    })
  }

  private get ownership() {
    const ownership = sessionOwnership(this.ctx)
    return typeof ownership?.ownsSession === 'function' && typeof ownership.accountOfSession === 'function' ? ownership : undefined
  }

  private accountOf(peer: PeerScope): string | undefined {
    if (peer.principal.kind !== 'dshAccount') return undefined
    return authentication(this.ctx)?.identityOf(peer)?.user.id
  }

  private owns(event: PendingInteraction): boolean {
    return this.ownership?.ownsSession(event.accountId, event.frame.agentId) === true
  }

  private deliver(event: PendingInteraction, viewer: Viewer): void {
    if (viewer.accountId !== event.accountId || viewer.accountId !== this.accountOf(viewer.peer) || !this.owns(event)) return
    viewer.delivered.add(event.frame.eventId)
    viewer.send(event.frame)
  }

  /** The published Remote registry supplies no resource readers for these session notifications. */
  private forwardNotification(frame: RemoteEventEmitFrame): void {
    const sessionId = scopedNotifications.get(frame.event)?.(frame.args)
    if (typeof sessionId !== 'string' || !sessionId) return
    const ownership = this.ownership
    const accountId = ownership?.accountOfSession(sessionId)
    if (accountId === undefined || ownership?.ownsSession(accountId, sessionId) !== true) return
    for (const viewer of this.viewers.values()) {
      if (viewer.accountId === accountId && this.accountOf(viewer.peer) === accountId) viewer.send(frame)
    }
  }

  private cancel(eventId: RemoteEventId): void {
    this.pending.delete(eventId)
    for (const viewer of this.viewers.values()) {
      if (viewer.delivered.delete(eventId)) viewer.send({ type: 'cancel', eventId })
    }
  }

  private async openEvents(peer: PeerScope, signal: AbortSignal): Promise<AsyncIterator<RemoteEventDownlinkFrame>> {
    signal.throwIfAborted()
    const gateway = this.ctx.get('typertGateway')
    if (gateway === undefined) throw new HttpError('INTERACTIONS_UNAVAILABLE', 503)
    const events = await gateway.wireStream.open(REMOTE_EVENT_STREAM_ENDPOINT, REMOTE_EVENT_STREAM_PAYLOAD, noUplink, peer, signal)
    return events[Symbol.asyncIterator]() as AsyncIterator<RemoteEventDownlinkFrame>
  }

  // An established interaction stream can fail after the HTTP request has already succeeded.
  private streamFailure(code: 'OWNER_STREAM_FAILED' | 'VIEWER_STREAM_FAILED' | 'VIEWER_BACKPRESSURE', accountId?: string) {
    try {
      const events = this.ctx.get('monitoring.events') as { record(input: object): void | Promise<void> } | undefined
      const pending = events?.record({
        action: 'gateway.interactions.failure', actorType: accountId ? 'user' : 'system', actorId: accountId ?? 'system',
        source: 'Server', origin: 'server', outcome: 'failure', targetType: 'gateway', code,
        error: { code, message: '网关交互流中断' },
      })
      if (pending) void pending.catch(() => {})
    } catch { /* Monitoring must not interfere with the stream lifecycle. */ }
  }

  private ownerStream(): NonNullable<AccountInteractions['owner']> {
    if (this.owner !== undefined) return this.owner
    this.lifetime.signal.throwIfAborted()
    const peer = this.connection.createPeer({ principal: { kind: 'owner' } })
    let ready!: (id: RemoteEventClientId) => void
    let failed!: (error: unknown) => void
    const opening = new Promise<RemoteEventClientId>((resolve, reject) => { ready = resolve; failed = reject })
    const owner = this.owner = { peer, ready: opening }
    let established = false
    void this.consumeOwner(peer, id => { established = true; ready(id) }).catch(error => {
      if (!established) failed(error)
      else if (!peer.signal.aborted && !this.lifetime.signal.aborted) this.streamFailure('OWNER_STREAM_FAILED')
    }).finally(async () => {
      if (this.owner === owner) this.owner = undefined
      this.pending.clear()
      for (const viewer of this.viewers.values()) viewer.stop()
      await peer.dispose()
    }).catch(() => {})
    return owner
  }

  private async consumeOwner(peer: PeerScope, ready: (id: RemoteEventClientId) => void): Promise<void> {
    const signal = AbortSignal.any([peer.signal, this.lifetime.signal])
    const events = await this.openEvents(peer, signal)
    try {
      const opening = await events.next()
      if (opening.done || opening.value.type !== 'ready') throw new HttpError('INTERACTIONS_UNAVAILABLE', 503)
      ready(opening.value.clientId)
      while (!signal.aborted) {
        const { done, value: frame } = await events.next()
        if (done) return
        if (frame.type === 'cancel') this.cancel(frame.eventId)
        if (frame.type === 'emit') this.forwardNotification(frame)
        if (frame.type !== 'waterfall' || !scopedEvents.has(frame.event)) continue
        const accountId = this.ownership?.accountOfSession(frame.agentId)
        if (accountId === undefined) continue
        const event = { accountId, frame, settling: false }
        this.pending.set(frame.eventId, event)
        for (const viewer of this.viewers.values()) this.deliver(event, viewer)
      }
    } finally { await events.return?.() }
  }

  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<RemoteEventDownlinkFrame> {
    const peer = this.ctx.invocation?.peer
    const accountId = peer === undefined ? undefined : this.accountOf(peer)
    if (peer === undefined || accountId === undefined) {
      throw new RemoteError('remote-access/denied', 'A current account session is required', {
        action: accountEventsEndpoint, reason: 'account-required',
      })
    }
    if (this.ownership === undefined) throw new HttpError('INTERACTIONS_UNAVAILABLE', 503)
    const stop = new AbortController()
    const lifetime = AbortSignal.any([signal, peer.signal, this.lifetime.signal, stop.signal])
    await this.ownerStream().ready
    const events = await this.openEvents(peer, lifetime)
    const opening = await events.next()
    if (opening.done || opening.value.type !== 'ready') {
      await events.return?.()
      throw new HttpError('INTERACTIONS_UNAVAILABLE', 503)
    }
    const first = opening.value
    const viewers = this.viewers
    const pending = this.pending
    const body = new ReadableStream<RemoteEventDownlinkFrame>({
      start: controller => {
        const close = () => {
          viewers.delete(first.clientId)
          controller.error(lifetime.reason)
        }
        if (lifetime.aborted) { close(); return }
        lifetime.addEventListener('abort', close, { once: true })
        const report = (code: 'VIEWER_STREAM_FAILED' | 'VIEWER_BACKPRESSURE') => this.streamFailure(code, accountId)
        const viewer: Viewer = {
          peer, accountId, delivered: new Set(), stop: () => stop.abort(),
          send(frame) {
            if (lifetime.aborted) return
            if (controller.desiredSize! <= 0) { report('VIEWER_BACKPRESSURE'); stop.abort(); return }
            controller.enqueue(frame)
          },
        }
        viewer.send(first)
        viewers.set(first.clientId, viewer)
        for (const event of pending.values()) this.deliver(event, viewer)
        void (async () => {
          try {
            while (!lifetime.aborted) {
              const { done, value } = await events.next()
              if (done) break
              if (value.type === 'emit' && !scopedNotifications.has(value.event)) viewer.send(value)
            }
          } catch {
            if (!lifetime.aborted) report('VIEWER_STREAM_FAILED')
          } finally {
            lifetime.removeEventListener('abort', close)
            viewers.delete(first.clientId)
            if (!lifetime.aborted) controller.close()
            await events.return?.()
          }
        })().catch(() => {})
      },
      cancel: () => stop.abort(),
    }, { highWaterMark: maxQueuedFrames })
    yield* body
  }

  async answer(request: Request, peer: PeerScope, carrier: ConnectionFetchHandler): Promise<Response> {
    const accountId = this.accountOf(peer)
    if (accountId === undefined) throw new HttpError('FORBIDDEN', 403)
    const envelope = readEnvelope(await request.json().catch(() => undefined))
    request.signal.throwIfAborted()
    const { result, rpcId, method, type } = envelope
    const viewer = this.viewers.get(result.clientId)
    if (viewer?.peer !== peer || viewer.accountId !== accountId || this.accountOf(peer) !== accountId) {
      throw new HttpError('FORBIDDEN', 403)
    }
    const ok = () => Response.json({ type: 'server-response', rpcId, result: { ok: true } })
    const event = this.pending.get(result.eventId)
    if (event === undefined) return ok()
    if (event.accountId !== accountId || !this.owns(event) || !viewer.delivered.has(result.eventId)) {
      throw new HttpError('FORBIDDEN', 403)
    }
    if (event.settling) throw new HttpError('INTERACTION_SETTLING', 409)
    if (result.outcome.kind === 'next' && [...this.viewers.values()].some(entry => entry !== viewer && entry.delivered.has(result.eventId))) {
      viewer.delivered.delete(result.eventId)
      return ok()
    }
    const owner = this.owner
    if (owner === undefined) throw new HttpError('INTERACTIONS_UNAVAILABLE', 503)
    event.settling = true
    try {
      const clientId = await owner.ready
      request.signal.throwIfAborted()
      if (this.pending.get(result.eventId) !== event || !this.owns(event) || this.accountOf(peer) !== accountId
        || this.viewers.get(result.clientId) !== viewer) throw new HttpError('FORBIDDEN', 403)
      const forwarded = new Request(request.url, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: request.signal,
        body: JSON.stringify({ type, rpcId, method, payload: { args: { ...result, clientId } } }),
      })
      const response = await carrier.fetch(forwarded, owner.peer)
      const outcome = await response.clone().json().catch(() => undefined)
      if (response.ok && outcome?.result?.ok === true) {
        viewer.delivered.delete(result.eventId)
        this.cancel(result.eventId)
      }
      return response
    } finally {
      event.settling = false
    }
  }
}
