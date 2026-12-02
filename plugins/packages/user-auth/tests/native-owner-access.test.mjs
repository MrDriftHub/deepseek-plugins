import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import { HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import * as NativeAccess from '../lib/native-access.js'

const resolveFromDsh = createRequire(import.meta.resolve('@deepseek-ai/dsh/package.json')).resolve
const published = async name => import(resolveFromDsh(`@deepseek-ai/${name}`))
const sessionIdType = '@deepseek-ai/dsh-session/types#SessionId'

const request = callback => sessionId => ({ request: callback(sessionId) })
const session = sessionId => ({ sessionId })
const address = sessionId => ({ address: { kind: 'session', sessionId } })
const initialRef = { id: 'fixture-goal', revision: 1 }

const cases = {
  'goals/get': agentId => ({ agentId }),
  'goals/create': agentId => ({ agentId, request: { objective: 'Finish the fixture' } }),
  'goals/edit': agentId => ({ agentId, ref: initialRef, request: { objective: 'Revise the fixture' } }),
  'goals/pause': agentId => ({ agentId, ref: initialRef }),
  'goals/resume': agentId => ({ agentId, ref: initialRef }),
  'goals/complete': agentId => ({ agentId, ref: initialRef }),
  'goals/clear': agentId => ({ agentId, ref: initialRef }),
  'session/page': request(address),
  'session/observeEvent': request(address),
  'session/observeProjections': request(session),
  'session/updateQueue': request(sessionId => ({ sessionId, itemId: 'fixture-message', action: { kind: 'remove' } })),
  'messageFeedback/list': request(session),
  'messageFeedback/put': request(sessionId => ({ sessionId, messageId: 'fixture-message', rating: 'positive', ifVersion: null })),
  'messageFeedback/delete': request(sessionId => ({ sessionId, messageId: 'fixture-message', ifVersion: 'fixture-version' })),
  'sessionFeedback/record': request(sessionId => ({ sessionId, text: 'Fixture feedback' })),
  'agentTeams/setEnabled': agentId => ({ agentId, enabled: true }),
}

const ownerOnly = {
  'session/fork': request(session),
  'job/list': request(session),
  'job/kill': request(sessionId => ({ sessionId, jobId: 'fixture-job' })),
  'job/follow': request(sessionId => ({ sessionId, jobId: 'fixture-job' })),
}

const platformReads = { 'web/listProviders': () => ({}) }
const matches = { ...cases, ...ownerOnly, ...platformReads }
const packages = [
  'dsh-goal', 'dsh-api-session-controller', 'dsh-message-feedback',
  'dsh-command-feedback', 'dsh-agent-team', 'dsh-api-job-controller', 'dsh-web',
]

/** The stock Gateway still validates and authorizes published declarations before calling these test doubles. */
class FixtureService extends TypertRemoteService {
  constructor(ctx, service, namespace, descriptors, calls) {
    super(ctx, service, { namespace })
    for (const descriptor of descriptors) {
      const action = `${namespace}/${descriptor.method}`
      const record = args => { calls.push({ action, args }) }
      this[descriptor.implementation ?? descriptor.method] = descriptor.mode === 'stream'
        ? async function* (...args) { record(args); yield { type: 'ready' } }
        : (...args) => { record(args); return undefined }
    }
  }
}

async function fixture(t) {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new HostConnectionService(ctx, [])
  await ctx.plugin(TypertRegistry).await()
  await ctx.plugin(RemoteAccess).await()
  await ctx.plugin(Gateway).await()

  // SessionController installs this resource kind centrally. Model the two
  // shapes used here, and leave the actual resource resolution to Gateway.
  ctx.typert.resources.register('session', { resolve({ args }) {
    const { request: body } = args
    return args.sessionId ?? body?.sessionId ?? body?.address?.sessionId
  } })
  ctx.typert.lookups.register('agent', {
    parameter: 'agent', wire: 'agentId', resource: 'session',
    hostTypeSymbol: '@deepseek-ai/dsh-agent#Agent', wireTypeSymbol: sessionIdType,
    resolve: id => ({ id }),
  })

  const sessions = new Map([['account-a', ['session-a']], ['account-b', ['session-b']]])
  const identities = new Map([...sessions.keys()].map(accountId => [`login-${accountId}`, {
    user: { id: accountId }, authorization: { role: 'member', capabilities: ['system.self.access'] },
  }]))
  ctx.provide('userAuth', { authorizeSession: id => identities.get(id) })
  ctx.provide('platform.workspaceOwnership.v1', { version: 1, workspaceIds: () => [] })
  ctx.provide('platform.sessionOwnership.v1', {
    version: 1, accountScopedCreates: true,
    sessionIds: accountId => sessions.get(accountId) ?? [],
  })
  await ctx.plugin(NativeAccess).await()

  const calls = []
  const descriptors = new Map()
  for (const pkg of packages) {
    const { TYPERT } = await published(pkg + '/typert')
    ctx.typert.register(TYPERT)
    const byService = new Map()
    for (const descriptor of TYPERT.invocations) {
      const action = `${descriptor.namespace}/${descriptor.method}`
      if (!Object.hasOwn(matches, action)) continue
      descriptors.set(action, descriptor)
      const next = byService.get(descriptor.service) ?? []
      byService.set(descriptor.service, [...next, descriptor])
    }
    for (const [service, list] of byService) new FixtureService(ctx, service, list[0].namespace, list, calls)
  }
  assert.deepEqual([...descriptors.keys()].sort(), Object.keys(matches).sort())

  const peer = (accountId, sessionId = `login-${accountId}`) => ctx.connection.createPeer({
    principal: { kind: 'dshAccount', accountId, sessionId },
  })
  const first = peer('account-a')
  const second = peer('account-b')
  const wrongLogin = peer('account-a', 'login-account-b')
  async function invoke(caller, action, sessionId) {
    const { namespace, method, mode } = descriptors.get(action)
    const args = matches[action](sessionId)
    if (mode === 'stream') {
      const frames = await ctx.typertGateway.stream({ namespace, method, args, peer: caller })
      for await (const frame of frames) return frame
    } else await ctx.typertGateway.invoke({ namespace, method, args, peer: caller })
  }
  return { ctx, peer, first, second, wrongLogin, invoke, calls, sessions, identities }
}

test('published RPC and stream declarations admit only the caller’s own session', async t => {
  const { first, second, wrongLogin, invoke, calls } = await fixture(t)
  for (const action of Object.keys(cases)) {
    const before = calls.length
    await assert.rejects(invoke(first, action, 'session-b'), { code: 'remote-access/denied' }, action)
    await assert.rejects(invoke(second, action, 'session-a'), { code: 'remote-access/denied' }, action)
    await assert.rejects(invoke(first, action, 'not-owned'), { code: 'remote-access/denied' }, action)
    await assert.rejects(invoke(wrongLogin, action, 'session-a'), { code: 'remote-access/denied' }, action)
    assert.equal(calls.length, before, `${action} must authorize before calling its implementation`)
    await invoke(first, action, 'session-a')
    await invoke(second, action, 'session-b')
    assert.equal(calls.length, before + 2, `${action} must reach the published binding for each owner`)
  }
})

test('ownership and login changes are rechecked, and fork and unscoped jobs stay outside the grants', async t => {
  const { ctx, first, second, invoke, calls, sessions, identities } = await fixture(t)
  await invoke(first, 'goals/get', 'session-a')
  for (const action of Object.keys(ownerOnly)) {
    await assert.rejects(invoke(first, action, 'session-a'), { code: 'remote-access/denied' }, action)
  }
  sessions.set('account-a', [])
  ctx.emit('platform/session-ownership-changed')
  await assert.rejects(invoke(first, 'goals/get', 'session-a'), { code: 'remote-access/denied' })
  identities.delete('login-account-b')
  ctx.emit('user-auth/session-revoked', 'login-account-b')
  await assert.rejects(invoke(second, 'goals/get', 'session-b'), { code: 'remote-access/denied' })
  assert.equal(calls.length, 1)
})

test('the platform web-provider catalog requires both administrator role and settings-read capability', async t => {
  const { ctx, peer, first, invoke, calls, identities } = await fixture(t)
  const platformReader = peer('account-admin')
  const details = { user: { id: 'account-admin' }, authorization: { role: 'admin', capabilities: ['system.self.access'] } }
  identities.set('login-account-admin', details)
  await assert.rejects(invoke(first, 'web/listProviders'), { code: 'remote-access/denied' })
  await assert.rejects(invoke(platformReader, 'web/listProviders'), { code: 'remote-access/denied' })
  details.authorization.capabilities.push('platform.settings.read')
  ctx.remoteAccess.invalidate()
  await invoke(platformReader, 'web/listProviders')
  assert.deepEqual(calls.map(call => call.action), ['web/listProviders'])
})
