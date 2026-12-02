import assert from 'node:assert/strict'
import test from 'node:test'
import { createOperations } from '../src/client/api.ts'

const endpoint = '/session-deletion/v1'
const account = {
  ready: true,
  scope: 'session',
  state: { enabled: true, approval: 'approved', capabilities: ['system.self.access'] },
}
const context = { workspaces: { list: {} }, sessions: { list: {} } }

test('an ended account scope cannot publish a late deletion capability', async t => {
  const scope = new AbortController()
  const reply = Promise.withResolvers()
  const fetch = t.mock.method(globalThis, 'fetch', (path, options) => {
    assert.equal(path, endpoint)
    assert.equal(options.credentials, 'same-origin')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.signal.aborted, false)
    return reply.promise
  })
  const { deletionAvailability } = createOperations(context, { getSnapshot: () => account }, scope.signal)
  const listener = t.mock.fn()
  deletionAvailability.subscribe(listener)
  scope.abort()
  reply.resolve(Response.json({ available: true }))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(listener.mock.callCount(), 0)
  assert.equal(deletionAvailability.getSnapshot(), undefined)
  const denied = createOperations(context, { getSnapshot: () => undefined }, new AbortController().signal, true)
  assert.equal(denied.deletionAvailability.getSnapshot(), false)
  assert.equal(fetch.mock.callCount(), 1)
})

test('single-session deletion distinguishes acceptance, completion, and business refusals', async t => {
  const signal = new AbortController().signal
  const cases = [
    [200, { status: 'deleted' }, 'deleted'],
    [202, { status: 'deleting' }, 'deleting'],
    [409, { error: { code: 'SESSION_DELETE_DESCENDANTS' } }, 'descendants'],
    [409, { error: { code: 'SESSION_DELETE_ACTIVE' } }, 'active'],
    [409, { error: { code: 'SESSION_DELETE_ARCHIVE_REQUIRED' } }, 'archive-required'],
    [404, { error: { code: 'SESSION_DELETE_NOT_FOUND' } }, 'unavailable'],
    [503, { error: { code: 'SESSION_DELETE_UNAVAILABLE' } }, 'disabled'],
    [401, {}, 'unavailable'],
    [403, {}, 'unavailable'],
    [202, { status: 'deleted' }, 'failed'],
  ]
  let response
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(path, endpoint)
    assert.equal(options.method, 'POST')
    assert.equal(options.credentials, 'same-origin')
    assert.equal(options.headers['Content-Type'], 'application/json')
    assert.equal(options.signal, signal)
    assert.deepEqual(JSON.parse(options.body), { sessionId: 'session-1' })
    return response
  })
  const operations = createOperations(context, { getSnapshot: () => account }, signal, true)
  for (const [status, body, expected] of cases) {
    response = Response.json(body, { status })
    assert.equal(await operations.deleteSession('session-1', signal), expected)
  }
})
