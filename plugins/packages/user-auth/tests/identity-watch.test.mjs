import assert from 'node:assert/strict'
import test from 'node:test'
import { watchIdentity } from '../src/client/identity-watch.ts'

test('only a live account socket replaces the session identity watch', t => {
  const opened = []
  class Source extends EventTarget {
    constructor(path) { super(); this.path = path; opened.push(this) }
    close = t.mock.fn()
  }
  const carrier = { connected: true }
  globalThis.window = new EventTarget()
  globalThis.EventSource = Source
  globalThis.DSH_ACCOUNT_EVENTS_V1 = carrier
  t.after(() => {
    delete globalThis.window
    delete globalThis.EventSource
    delete globalThis.DSH_ACCOUNT_EVENTS_V1
  })
  const invalidate = t.mock.fn()
  const stop = watchIdentity('/auth/state/v1/watch', invalidate, t.mock.fn())
  assert.equal(opened.length, 0)
  carrier.connected = false
  window.dispatchEvent(new Event('dsh:account-transport-changed'))
  assert.deepEqual(opened.map(source => source.path), ['/auth/state/v1/watch'])
  opened[0].dispatchEvent(new Event('identity-changed'))
  assert.equal(invalidate.mock.callCount(), 1)
  carrier.connected = true
  window.dispatchEvent(new Event('dsh:account-transport-changed'))
  assert.equal(opened[0].close.mock.callCount(), 1)
  opened[0].dispatchEvent(new Event('identity-changed'))
  assert.equal(invalidate.mock.callCount(), 1)
  stop()
  carrier.connected = false
  window.dispatchEvent(new Event('dsh:account-transport-changed'))
  assert.equal(opened.length, 1)
})
