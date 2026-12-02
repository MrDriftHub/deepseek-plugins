import assert from 'node:assert/strict'
import test from 'node:test'
import { observePluginAccess } from '../src/client/authorization.ts'
import { observeManagerEvents } from '../src/client/transport.ts'

function source(value) {
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next) {
      value = next
      for (const listener of listeners) listener()
    },
  }
}

test('only an authorized administrator with an active panel or pending work holds the stream', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const streams = []
  class EventStream extends EventTarget {
    closed = false
    constructor(path) {
      super()
      assert.equal(path, '/system/api/plugin-manager/events')
      streams.push(this)
    }
    close() { this.closed = true }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'EventSource')
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: EventStream })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'EventSource', previous)
    else delete globalThis.EventSource
  })
  const access = role => ({ ready: true, scope: 'session', state: {
    role, enabled: true, approval: 'approved', capabilities: ['platform.settings.read'],
  } })
  const authorization = source(access('member'))
  const panel = source('plugins')
  const workPending = source(false)
  const changed = t.mock.fn()
  const updateState = t.mock.fn()
  const installLog = t.mock.fn()
  const stop = observePluginAccess({ get: () => authorization }, () => observeManagerEvents(
    [panel, workPending],
    () => panel.getSnapshot() === 'plugins' || workPending.getSnapshot(),
    { changed, installLog, installState() {}, updateState },
  ))
  t.after(stop)
  assert.equal(streams.length, 0)

  panel.set('data-management')
  authorization.set(access('admin'))
  assert.equal(streams.length, 0)
  panel.set('plugins')
  assert.equal(streams.length, 1)
  streams[0].dispatchEvent(new Event('open'))
  assert.equal(changed.mock.callCount(), 1)

  workPending.set(true)
  panel.set('data-management')
  t.mock.timers.tick(2000)
  assert.equal(streams[0].closed, false)
  streams[0].dispatchEvent(new MessageEvent('update-state', { data: '{"step":"applying"}' }))
  assert.deepEqual(updateState.mock.calls[0].arguments, [{ step: 'applying' }])

  workPending.set(false)
  streams[0].dispatchEvent(new MessageEvent('install-log', { data: '{"text":"finished"}' }))
  assert.deepEqual(installLog.mock.calls[0].arguments, [{ text: 'finished' }])
  t.mock.timers.tick(500)
  panel.set('plugins')
  t.mock.timers.tick(1000)
  assert.equal(streams.length, 1)
  assert.equal(streams[0].closed, false)
  panel.set('data-management')
  t.mock.timers.tick(1000)
  assert.equal(streams[0].closed, true)
  panel.set('plugins')
  assert.equal(streams.length, 2)
  streams[1].dispatchEvent(new Event('open'))
  assert.equal(changed.mock.callCount(), 2)
  authorization.set(access('member'))
  assert.equal(streams[1].closed, true)
})
