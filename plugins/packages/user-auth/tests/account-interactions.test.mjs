import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { Context } from '@deepseek-ai/cordis'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import { REMOTE_EVENT_RESULT_ENDPOINT } from '@deepseek-ai/dsh-api-gateway/stream-protocol'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import * as Remotes from '@deepseek-ai/dsh-api-remotes'
import { HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { AccountInteractions, accountEventsEndpoint } from '../lib/account-interactions.js'
import { cookieNameForOrigin } from '../lib/http.js'
import { AuthCore, Config, UserAuthentication } from '../lib/index.js'
import * as NativeAccess from '../lib/native-access.js'

const requireFromRemotes = createRequire(import.meta.resolve('@deepseek-ai/dsh-api-remotes/package.json'))
const { default: UserQuestions } = await import(requireFromRemotes.resolve('@deepseek-ai/dsh-user-questions'))
const { TYPERT: userQuestionsTypes } = await import(requireFromRemotes.resolve('@deepseek-ai/dsh-user-questions/typert'))
const origin = 'http://127.0.0.1'
const noUplink = { async *[Symbol.asyncIterator]() {} }
const choices = [{ label: 'First' }, { label: 'Second' }]
const normal = { id: 'choice', question: 'Choose a fixture option', options: choices }
const review = {
  id: 'plan-review', question: 'Approve this fixture plan?', detail: '# Fixture plan\n\n- Check the answer.',
  options: [{ label: 'Approve' }, { label: 'Keep planning' }],
  intent: { kind: 'plan-review', approve: 'Approve', callId: 'fixture-review-call' },
}

test('browser event bridge keeps the native mux and publishes only open/close facts', () => {
  const wires = []
  const window = new EventTarget()
  const facts = []
  const context = {
    Event, EventTarget, MessageEvent, URL, window, location: { origin },
    __DSH_TRANSPORT__: {
      createWebSocket() {
        const sent = []
        const socket = Object.assign(new EventTarget(), { sent, send: data => sent.push(data) })
        wires.push(socket)
        return socket
      },
    },
  }
  window.addEventListener('dsh:account-transport-changed', () => facts.push(context.DSH_ACCOUNT_EVENTS_V1.connected))
  window.addEventListener('dsh:identity-changed', () => facts.push('invalidate'))
  runInNewContext(readFileSync(new URL('../public/account-interactions.js', import.meta.url), 'utf8'), context)
  const connect = context.__DSH_TRANSPORT__.createWebSocket
  const first = connect('ws://127.0.0.1/api/remote.mux')
  const second = connect('ws://127.0.0.1/api/remote.mux')
  const other = connect('ws://127.0.0.1/api/unrelated')
  assert.equal(other, wires[2])
  other.dispatchEvent(new Event('open'))
  assert.equal(context.DSH_ACCOUNT_EVENTS_V1.connected, false)

  const frames = []
  first.addEventListener('message', event => frames.push(event.data))
  first.send('{"type":"open","streamId":"one","endpoint":"$events","payload":{"args":{}}}')
  const unrelated = '{"type":"open","streamId":"two","endpoint":"session/follow"}'
  first.send(unrelated)
  assert.deepEqual(wires[0].sent.map(JSON.parse), [
    { type: 'open', streamId: 'one', endpoint: accountEventsEndpoint, payload: { args: {} } }, JSON.parse(unrelated),
  ])
  wires[0].dispatchEvent(new MessageEvent('message', { data: 'native frame' }))
  assert.deepEqual(frames, ['native frame'])

  wires[0].dispatchEvent(new Event('open'))
  wires[1].dispatchEvent(new Event('open'))
  assert.equal(context.DSH_ACCOUNT_EVENTS_V1.connected, true)
  wires[0].dispatchEvent(new Event('close'))
  assert.equal(context.DSH_ACCOUNT_EVENTS_V1.connected, true)
  wires[1].dispatchEvent(new Event('close'))
  assert.equal(context.DSH_ACCOUNT_EVENTS_V1.connected, false)
  assert.deepEqual(facts, [true, false, 'invalidate'])
  assert.ok(second instanceof EventTarget)
})

function rpc(method, args) {
  return new Request(origin + '/api/' + method, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'fixture-rpc', method, payload: { args } }),
  })
}

function memoryAuthStore() {
  const tables = { users: {}, sessions: {} }
  return {
    async loadAll() { return { tables: structuredClone(tables), global: null } },
    async putRecord(table, key, value) { tables[table][key] = structuredClone(value) },
    async deleteRecords(table, keys) { for (const key of keys) delete tables[table][key] },
    async close() {},
  }
}

async function fixture(t) {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new HostConnectionService(ctx, [])
  await ctx.plugin(TypertRegistry).await()
  await ctx.plugin(RemoteAccess).await()
  await ctx.plugin(Gateway).await()
  await ctx.plugin(Remotes).await()

  const agents = new Map()
  const owners = new Map()
  const sessionIdType = '@deepseek-ai/dsh-session/types#SessionId'
  ctx.typert.register(userQuestionsTypes)
  ctx.typert.lookups.register('agent', {
    parameter: 'agent', wire: 'agentId', resource: 'session',
    hostTypeSymbol: '@deepseek-ai/dsh-agent#Agent', wireTypeSymbol: sessionIdType,
    resolve: id => agents.get(id),
  })
  ctx.typert.contexts.registerHost('agent', {
    wire: 'agentId', wireTypeSymbol: sessionIdType, resource: 'session', resolve: id => agents.get(id)?.ctx,
  })
  ctx.provide('agents', { get: id => agents.get(id) })
  // Use the published projection fold with an in-memory Session event log.
  ctx.provide('sessionProjections', {
    register: projection => ({
      stateOf: session => session.events.reduce(projection.apply, projection.init(session.header, 0)),
    }),
  })
  const config = Config({ admission: 'native' })
  const core = await AuthCore.open(memoryAuthStore(), { ...config, onSessionRevoked: id => auth.revokePeer(id) })
  const auth = new UserAuthentication(ctx, core, undefined, config)
  ctx.effect(() => () => auth.close(), 'dispose fixture authentication')
  ctx.provide('platform.workspaceOwnership.v1', { version: 1, workspaceIds: () => [] })
  ctx.provide('platform.sessionOwnership.v1', {
    version: 1, accountScopedCreates: true,
    accountOfSession: sessionId => owners.get(sessionId),
    ownsSession: (accountId, sessionId) => owners.get(sessionId) === accountId,
    sessionIds: accountId => [...owners.entries()].filter(([, owner]) => owner === accountId).map(([id]) => id),
  })
  await ctx.plugin(UserQuestions).await()
  await ctx.plugin(NativeAccess).await()

  const interactions = new AccountInteractions(ctx, ctx.connection)
  const carrier = ctx.connection.createSharedFetchHandler('/api')
  const signal = AbortSignal.timeout(4_000)

  async function login(username, sessionId) {
    const credentials = { username, password: 'fixture-passphrase' }
    const account = await core.register(credentials, config.registrationApproval === 'auto' ? 'approved' : 'pending')
    const login = await core.login(credentials, { requireApproval: true })
    const base = new URL(origin)
    const request = new Request(origin + '/api/remote.mux', { headers: {
      host: base.host, origin, cookie: cookieNameForOrigin(base) + '=' + login.token,
    } })
    const { peer } = auth.admitNative(request)
    assert.equal(peer?.principal.kind, 'dshAccount')
    assert.equal(peer.principal.accountId, account.id)
    const inbox = { nextTurn: [], nextStep: [] }
    const agent = {
      id: sessionId, ctx, inbox, session: { header: { origin: 'user' }, events: [] },
      steer: message => inbox.nextTurn.push(message),
    }
    agents.set(sessionId, agent)
    owners.set(sessionId, account.id)
    return { peer, agent }
  }

  async function watch(peer) {
    const stream = await ctx.typertGateway.wireStream.open(accountEventsEndpoint, { args: {} }, noUplink, peer, signal)
    const reader = stream[Symbol.asyncIterator]()
    const read = async () => {
      const { value, done } = await reader.next()
      assert.equal(done, false, 'expected a forwarded event frame')
      return value
    }
    const opening = await read()
    assert.equal(opening.type, 'ready')
    return { clientId: opening.clientId, read, close: () => reader.return() }
  }

  return {
    login,
    watch,
    createPeer: principal => ctx.connection.createPeer({ principal }),
    emit: (event, ...args) => ctx.emit(event, ...args),
    async submit(peer, method, args) { return (await carrier.fetch(rpc(method, args), peer)).json() },
    open: (peer, method, args) => ctx.typertGateway.wireStream.open(method, { args }, noUplink, peer, signal),
    ask(agent, question, abort = signal) {
      const result = ctx.userQuestions.ask({ agent, questions: [question], signal: abort })
      // A test assertion may fail before it consumes the native request result.
      void result.catch(() => {})
      return result
    },
    askTimed(agent, question, callId) {
      const result = ctx.userQuestions.askTimed({ agent, questions: [question], signal }, callId, 500)
      void result.catch(() => {})
      return result
    },
    async answer(peer, clientId, eventId, outcome) {
      const reply = await interactions.answer(rpc(REMOTE_EVENT_RESULT_ENDPOINT, { clientId, eventId, outcome }), peer, carrier)
      assert.equal(reply.status, 200)
      const envelope = await reply.json()
      assert.equal(envelope.type, 'server-response')
      assert.equal(envelope.rpcId, 'fixture-rpc')
      assert.equal(envelope.result.ok, true)
    },
  }
}

test('the account event stream cannot be opened by a non-account peer', { timeout: 5_000 }, async t => {
  const { createPeer, watch } = await fixture(t)
  const owner = createPeer({ kind: 'owner' })
  t.after(() => owner.dispose())
  await assert.rejects(watch(owner), { code: 'remote-access/denied' })
})

test('native questions and plan reviews reach only the owning account and resume their caller', { timeout: 5_000 }, async t => {
  const { login, watch, ask, answer } = await fixture(t)
  const first = await login('first-account', 'first-session')
  const second = await login('second-account', 'second-session')
  const [firstViewer, secondViewer] = await Promise.all([watch(first.peer), watch(second.peer)])

  const firstResult = ask(first.agent, normal)
  const secondResult = ask(second.agent, review)
  const [questionFrame, reviewFrame] = await Promise.all([firstViewer.read(), secondViewer.read()])
  assert.equal(questionFrame.type, 'waterfall')
  assert.equal(questionFrame.event, 'user-questions/request')
  assert.equal(questionFrame.agentId, first.agent.id)
  assert.deepEqual(questionFrame.request.questions, [normal])
  assert.equal(reviewFrame.type, 'waterfall')
  assert.equal(reviewFrame.event, 'user-questions/request')
  assert.equal(reviewFrame.agentId, second.agent.id)
  assert.deepEqual(reviewFrame.request.questions, [review])

  const acceptedAnswer = { answers: [{ id: normal.id, selected: ['Second'] }] }
  const acceptedReview = { answers: [{ id: review.id, selected: ['Approve'] }] }
  const approval = { kind: 'result', value: acceptedReview }
  await assert.rejects(answer(first.peer, firstViewer.clientId, reviewFrame.eventId, approval), { status: 403 })
  await assert.rejects(answer(first.peer, secondViewer.clientId, reviewFrame.eventId, approval), { status: 403 })
  await answer(first.peer, firstViewer.clientId, questionFrame.eventId, { kind: 'result', value: acceptedAnswer })
  await answer(second.peer, secondViewer.clientId, reviewFrame.eventId, approval)
  assert.deepEqual(await firstResult, acceptedAnswer)
  assert.deepEqual(await secondResult, acceptedReview)
})

test('stock preset and goal notifications with no resource declaration reach only the owning account', { timeout: 5_000 }, async t => {
  const { login, watch, emit } = await fixture(t)
  const first = await login('first-account', 'first-session')
  const second = await login('second-account', 'second-session')
  const [firstViewer, secondViewer] = await Promise.all([watch(first.peer), watch(second.peer)])

  const firstGoal = { sessionId: first.agent.id, goal: { id: 'goal-first', revision: 1, activation: 'armed' } }
  const secondGoal = { sessionId: second.agent.id, goal: { id: 'goal-second', revision: 2, activation: 'disarmed' } }
  emit('credentials/reference-updated', 'UNRELATED_ADMIN_REFERENCE')
  emit('goal/activation-changed', {})
  emit('goal/activation-changed', { sessionId: 'unowned-session' })
  emit('agent-preset/selected', second.agent.id, 'work')
  emit('goal/activation-changed', firstGoal)
  emit('agent-preset/selected', first.agent.id, 'standard')
  emit('goal/activation-changed', secondGoal)

  assert.deepEqual(await firstViewer.read(), { type: 'emit', event: 'goal/activation-changed', args: [firstGoal] })
  assert.deepEqual(await firstViewer.read(), { type: 'emit', event: 'agent-preset/selected', args: [first.agent.id, 'standard'] })
  assert.deepEqual(await secondViewer.read(), { type: 'emit', event: 'agent-preset/selected', args: [second.agent.id, 'work'] })
  assert.deepEqual(await secondViewer.read(), { type: 'emit', event: 'goal/activation-changed', args: [secondGoal] })
})

test('stock session notifications use account resource grants and keep catalog invalidations available', { timeout: 5_000 }, async t => {
  const { login, watch, emit } = await fixture(t)
  const first = await login('first-account', 'first-session')
  const second = await login('second-account', 'second-session')
  const [firstViewer, secondViewer] = await Promise.all([watch(first.peer), watch(second.peer)])

  emit('api-session/status', first.agent.id, true)
  emit('api-session/activity', second.agent.id, 123)
  emit('api-session/error', first.agent.id, 'Fixture agent error')
  emit('api-session/removed', second.agent.id)
  emit('plugin-manager/install-log', { requestId: 'private-install', text: 'private' })
  emit('commands/change')

  assert.deepEqual(await firstViewer.read(), { type: 'emit', event: 'api-session/status', args: [first.agent.id, true] })
  assert.deepEqual(await firstViewer.read(), { type: 'emit', event: 'api-session/error', args: [first.agent.id, 'Fixture agent error'] })
  assert.deepEqual(await secondViewer.read(), { type: 'emit', event: 'api-session/activity', args: [second.agent.id, 123] })
  assert.deepEqual(await secondViewer.read(), { type: 'emit', event: 'api-session/removed', args: [second.agent.id] })
  const invalidation = { type: 'emit', event: 'commands/change', args: [] }
  assert.deepEqual(await firstViewer.read(), invalidation)
  assert.deepEqual(await secondViewer.read(), invalidation)
})

test('a pending native question replays after reconnect and cancels in the current stream', { timeout: 5_000 }, async t => {
  const { login, watch, ask, answer } = await fixture(t)
  const { agent, peer } = await login('account', 'session')
  const old = await watch(peer)
  const turn = new AbortController()
  t.after(() => turn.abort())
  const result = ask(agent, normal, turn.signal)
  const frame = await old.read()
  await old.close()
  const current = await watch(peer)
  assert.notEqual(current.clientId, old.clientId)
  assert.deepEqual(await current.read(), frame)
  await assert.rejects(answer(peer, old.clientId, frame.eventId, { kind: 'next' }), { status: 403 })

  turn.abort()
  await assert.rejects(result, { code: 'ASK_ABORTED' })
  assert.deepEqual(await current.read(), { type: 'cancel', eventId: frame.eventId })
  await answer(peer, current.clientId, frame.eventId, { kind: 'next' })
})

test('a timed question can be claimed and continued only by its session owner', { timeout: 5_000 }, async t => {
  const { login, watch, askTimed, open, submit } = await fixture(t)
  const first = await login('first-account', 'first-session')
  const second = await login('second-account', 'second-session')
  const viewer = await watch(first.peer)
  const callId = 'continued-question'
  const events = first.agent.session.events
  events.push({ seq: 0, type: 'request/header', data: { header: {
    tools: [{ name: 'ask_user_question', parameters: { properties: { timeout: { type: 'integer' } } } }],
  } } })
  events.push({ seq: 1, type: 'tool/call', data: {
    name: 'ask_user_question', callId, arguments: JSON.stringify({ questions: [normal] }),
  } })

  const pending = askTimed(first.agent, normal, callId)
  const frame = await viewer.read()
  assert.deepEqual(frame.request.wait, { callId, timed: true })
  const address = { agentId: first.agent.id, callId }
  await assert.rejects(open(second.peer, 'userQuestions/attachWait', address), { code: 'remote-access/denied' })
  const allowed = await open(first.peer, 'userQuestions/attachWait', address)
  const claim = allowed[Symbol.asyncIterator]()
  const remaining = await claim.next()
  assert.equal(remaining.done, false)
  assert.ok(remaining.value.remainingMs > 0)
  await claim.return()

  const timeoutResult = await pending
  assert.deepEqual(timeoutResult, { pending: true, callId })
  assert.deepEqual(await viewer.read(), { type: 'cancel', eventId: frame.eventId })
  events.push({ seq: 2, type: 'tool/result', data: { message: {
    toolCallId: callId, content: [{ type: 'text', text: JSON.stringify(timeoutResult) }],
  } } })
  const args = { ...address, answer: { answers: [{ id: normal.id, selected: ['Second'] }] } }

  const denied = await submit(second.peer, 'userQuestions/answer', args)
  assert.equal(denied.result.ok, false)
  assert.equal(denied.result.error.code, 'remote-access/denied')
  assert.deepEqual(first.agent.inbox.nextTurn, [])

  const accepted = await submit(first.peer, 'userQuestions/answer', args)
  assert.deepEqual(accepted.result, { ok: true, value: true })
  assert.deepEqual(first.agent.inbox.nextTurn[0].source, { kind: 'user-question-reply', callId, outcome: 'answered' })
  const duplicate = await submit(first.peer, 'userQuestions/answer', args)
  assert.equal(duplicate.result.ok, false)
  assert.equal(first.agent.inbox.nextTurn.length, 1)
})
