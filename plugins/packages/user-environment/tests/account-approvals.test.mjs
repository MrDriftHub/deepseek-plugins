import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import { HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { AuthCore, Config, UserAuthentication } from '../../user-auth/lib/index.js'
import * as NativeAccess from '../../user-auth/lib/native-access.js'
import * as AccountApprovals from '../lib/account-approvals.js'
import { approvalFeedEndpoint } from '../lib/approval-feed.js'
import { sessionOwnershipKey } from '../lib/central-session-state.js'

test('native approval stream isolates ordinary accounts and closes when their login ends', { timeout: 6000 }, async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const connection = new HostConnectionService(ctx, [])
  await ctx.plugin(TypertRegistry).await()
  await ctx.plugin(RemoteAccess).await()
  await ctx.plugin(Gateway).await()
  let approvalHandler
  ctx.provide('webServer', {
    register(route) {
      if (route.path === '/session-approvals/v1') approvalHandler = route.handler
      return () => {}
    },
    registerUpgrade: () => () => {},
  })
  ctx.provide('approval', {})
  ctx.provide('platform.workspaceOwnership.v1', { version: 1, workspaceIds: () => [] })
  const accounts = new Map()
  ctx.provide(sessionOwnershipKey, {
    version: 1, accountScopedCreates: true,
    accountOfSession: id => accounts.get(id),
    sessionIds: account => [...accounts].filter(([, owner]) => owner === account).map(([id]) => id),
    ownsSession: (account, id) => accounts.get(id) === account,
  })
  const store = { users: {}, sessions: {} }
  const config = Config({ admission: 'native' })
  const core = await AuthCore.open({
    async loadAll() { return { tables: structuredClone(store), global: null } },
    async putRecord(table, id, value) { store[table][id] = structuredClone(value) },
    async deleteRecords(table, ids) { for (const id of ids) delete store[table][id] },
    async close() {},
  }, { ...config, onSessionRevoked: id => auth.revokePeer(id) })
  const auth = new UserAuthentication(ctx, core, undefined, config)
  connection.admit = request => auth.admitNative(request)
  ctx.effect(() => () => auth.close())
  await ctx.plugin(NativeAccess).await()
  await ctx.plugin(AccountApprovals).await()

  const noUplink = { async *[Symbol.asyncIterator]() {} }
  const open = async (peer, signal) => (await ctx.typertGateway.wireStream.open(
    approvalFeedEndpoint, { args: {} }, noUplink, peer, signal,
  ))[Symbol.asyncIterator]()
  async function login(username, sessionId) {
    const credentials = { username, password: 'fixture-passphrase' }
    const account = await core.register(credentials, 'approved')
    const { token } = await core.login(credentials, { requireApproval: true })
    const { peer } = auth.admitNative(new Request('http://127.0.0.1/api/remote.mux', {
      headers: { host: '127.0.0.1', origin: 'http://127.0.0.1', cookie: 'dsh_auth_dev=' + token },
    }))
    assert.equal(peer?.principal.accountId, account.id)
    accounts.set(sessionId, account.id)
    return { token, peer }
  }
  const first = await login('first-test-account', 'first-session')
  const second = await login('second-test-account', 'second-session')
  const firstStream = await open(first.peer, AbortSignal.timeout(5000))
  const secondStream = await open(second.peer, AbortSignal.timeout(5000))
  const owner = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  const ownerStream = await open(owner, AbortSignal.timeout(5000))
  await assert.rejects(ownerStream.next(), { code: 'remote-access/denied' })
  await owner.dispose()
  assert.deepEqual((await firstStream.next()).value.requests, [])
  assert.deepEqual((await secondStream.next()).value.requests, [])

  const approval = new AbortController()
  t.after(() => approval.abort())
  const request = sessionId => ctx.waterfall('approval/request', {
    agent: { id: sessionId }, toolName: 'fixture', signal: approval.signal,
  }, () => Promise.resolve('unavailable'))
  const firstRequest = request('first-session')
  const secondRequest = request('second-session')
  const firstSnapshot = (await firstStream.next()).value
  assert.deepEqual(firstSnapshot.requests.map(view => view.sessionId), ['first-session'])
  assert.deepEqual((await secondStream.next()).value.requests.map(view => view.sessionId), ['second-session'])

  const { id, sessionId } = firstSnapshot.requests[0]
  const foreignAnswer = Object.assign(Readable.from([Buffer.from(JSON.stringify({ id, sessionId, decision: 'allowed-once' }))]), {
    method: 'POST', url: '/session-approvals/v1/answer', headers: {
      host: '127.0.0.1', origin: 'http://127.0.0.1', cookie: 'dsh_auth_dev=' + second.token,
    },
  })
  let deniedStatus
  await approvalHandler(foreignAnswer, { writeHead: status => { deniedStatus = status }, end: () => {} })
  assert.equal(deniedStatus, 404)

  const waiting = firstStream.next()
  void waiting.catch(() => {})
  await core.logout(first.token)
  await assert.rejects(waiting, { code: 'gateway/cancelled' })
  approval.abort()
  assert.equal(await firstRequest, 'cancelled')
  assert.equal(await secondRequest, 'cancelled')
  assert.deepEqual((await secondStream.next()).value.requests, [])
  await secondStream.return()
})
