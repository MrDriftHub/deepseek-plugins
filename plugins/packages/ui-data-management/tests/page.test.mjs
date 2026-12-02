import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import { createElement } from 'react'
import { createOperations } from '../src/client/api.ts'
import { en } from '../src/client/locales.ts'

const require = createRequire(import.meta.url)
const dom = new JSDOM('', { url: 'http://127.0.0.1:3080/' })
globalThis.window = dom.window
globalThis.document = dom.window.document
after(() => dom.window.close())

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/client/Page.tsx', import.meta.url))],
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', packages: 'external',
  plugins: [{ name: 'stub-style', setup(builder) {
    builder.onResolve({ filter: /\.css\?inline$/ }, () => ({ path: 'style', namespace: 'data-page-fixture' }))
    builder.onLoad({ filter: /.*/, namespace: 'data-page-fixture' }, () => ({ contents: 'export default ""' }))
  } }],
})
const client = { exports: {} }
new Function('require', 'module', 'exports', outputFiles[0].text)(require, client, client.exports)
const { DataPage } = client.exports
const { act, fireEvent, render } = require('@testing-library/react')

const archivedId = 'archive'
const title = 'Archived thread'
const restore = `Restore ${title}`
const remove = `Delete ${title}`
const snapshot = value => ({ subscribe: () => () => {}, getSnapshot: () => value })

function operationsForAccount(t, initialAvailability = undefined, {
  workspaces = snapshot({ items: [], archivedSessionIds: [archivedId], phase: 'ready', state: 'idle' }),
  rows = { [archivedId]: title },
  rpc,
} = {}) {
  const ctx = {
    get: name => name === 'connection' ? { rpc: { call: rpc } } : undefined,
    workspaces: { list: workspaces },
    sessions: { list: snapshot({
      ids: Object.keys(rows),
      byId: Object.fromEntries(Object.entries(rows).map(([id, title]) => [id, {
        title, blank: false, updatedAt: 20,
        projectionValues: { title, sessionListMetadata: { blank: false, lastPromptAt: 20 } },
      }])),
      phase: 'ready',
    }) },
  }
  const account = snapshot({
    ready: true, scope: 'session',
    state: { enabled: true, approval: 'approved', capabilities: ['system.self.access'] },
  })
  const lifetime = new AbortController()
  t.after(() => lifetime.abort())
  return createOperations(ctx, account, lifetime.signal, initialAvailability)
}

function renderPage(operations, allowRestore = true) {
  const translate = (key, values = {}) => en[key].replace(/\{([^}]+)\}/g, (_, name) => values[name])
  return render(createElement(DataPage, {
    operations,
    t: translate,
    useRemoteAccess: () => true,
    useSessionAccess: () => allowRestore,
  }))
}

function pickArchive(view) {
  fireEvent.click(view.getByRole('tab', { name: en.archived }))
}

for (const available of [true, false]) {
  test(`archived actions show immediately from the initial deletion capability (${available})`, t => {
    const request = t.mock.method(globalThis, 'fetch', () => Promise.resolve(new Response(null, { status: 404 })))
    const view = renderPage(operationsForAccount(t, available))
    t.after(view.unmount)
    pickArchive(view)

    assert.equal(view.queryByRole('status', { name: en.loading }), null)
    assert.equal(view.getByRole('button', { name: restore }).disabled, false)
    assert.equal(view.queryByRole('button', { name: remove })?.disabled, available ? false : undefined)
    assert.equal(request.mock.callCount(), 0)
  })
}

test('archived actions wait for one shared capability check across panel reopens', async t => {
  const reply = Promise.withResolvers()
  const request = t.mock.method(globalThis, 'fetch', () => reply.promise)
  const operations = operationsForAccount(t)
  const firstView = renderPage(operations)
  t.after(firstView.unmount)
  pickArchive(firstView)
  assert.equal(request.mock.callCount(), 1)
  assert.equal(request.mock.calls[0].arguments[0], '/session-deletion/v1')
  assert.ok(firstView.queryByRole('status', { name: en.loading }))
  assert.equal(firstView.queryByRole('button', { name: restore }), null)
  assert.equal(firstView.queryByRole('button', { name: remove }), null)
  firstView.unmount()

  const reopened = renderPage(operations)
  t.after(reopened.unmount)
  pickArchive(reopened)
  assert.equal(request.mock.callCount(), 1)
  assert.equal(reopened.queryByRole('button', { name: restore }), null)
  assert.equal(reopened.queryByRole('button', { name: remove }), null)

  await act(async () => reply.resolve(Response.json({ available: true })))
  assert.equal(reopened.getByRole('button', { name: restore }).disabled, false)
  assert.equal(reopened.getByRole('button', { name: remove }).disabled, false)
  reopened.unmount()

  const afterResolution = renderPage(operations)
  t.after(afterResolution.unmount)
  pickArchive(afterResolution)
  assert.equal(afterResolution.getByRole('button', { name: restore }).disabled, false)
  assert.equal(afterResolution.getByRole('button', { name: remove }).disabled, false)
  assert.equal(request.mock.callCount(), 1)
})

test('archive completion still exposes restore when deletion capability is denied', async t => {
  const reply = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', () => reply.promise)
  const view = renderPage(operationsForAccount(t))
  t.after(view.unmount)
  pickArchive(view)
  await act(async () => reply.resolve(new Response(null, { status: 403 })))
  assert.equal(view.getByRole('button', { name: restore }).disabled, false)
  assert.equal(view.queryByRole('button', { name: remove }), null)
})

test('archive rows with no session write access do not expose permanent deletion', t => {
  const view = renderPage(operationsForAccount(t, true), false)
  t.after(view.unmount)
  pickArchive(view)
  assert.equal(view.getByRole('button', { name: restore }).disabled, true)
  assert.equal(view.queryByRole('button', { name: remove }), null)
})

function workspaceFeed(ids) {
  const listeners = new Set()
  let value = { items: [], archivedSessionIds: ids, phase: 'ready', state: 'idle' }
  return {
    getSnapshot: () => value,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    replaceArchived(archivedSessionIds) {
      value = { ...value, archivedSessionIds }
      for (const listener of listeners) listener()
    },
  }
}

function pendingRpc(signal) {
  return new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
}

test('a stalled restore remains navigable, ends as unconfirmed, and can be retried', async t => {
  const timeout = new AbortController()
  const deadline = t.mock.method(AbortSignal, 'timeout', () => timeout.signal)
  const workspaces = workspaceFeed([archivedId])
  const rpc = t.mock.fn((channel, endpoint, payload, signal) => pendingRpc(signal))
  const view = renderPage(operationsForAccount(t, true, {
    rpc, workspaces, rows: { [archivedId]: title, current: 'Current thread' },
  }))
  t.after(view.unmount)
  pickArchive(view)
  fireEvent.click(view.getByRole('button', { name: restore }))

  assert.equal(deadline.mock.calls[0].arguments[0], 8000)
  assert.deepEqual(rpc.mock.calls[0].arguments.slice(0, 3), [
    '/api', 'workspace/unarchiveSession', { args: { request: { sessionId: archivedId } } },
  ])
  assert.ok(view.getByText(en.restoring))
  assert.equal(view.getByRole('button', { name: restore }).disabled, true)
  fireEvent.click(view.getByRole('tab', { name: en.unarchived }))
  assert.ok(view.getByText('Current thread'))

  await act(async () => timeout.abort())
  assert.equal(rpc.mock.calls[0].arguments[3].aborted, true)
  assert.equal(view.getByRole('alert').textContent, en.restoreUnconfirmed)
  assert.equal(view.getByRole('button', { name: 'Archive Current thread' }).disabled, false)
  pickArchive(view)
  assert.ok(view.getByText(en.restoreUnconfirmed, { selector: '.dm-row-error' }))
  assert.equal(view.getByRole('button', { name: restore }).disabled, false)
})

test('restore accepts current server workspace membership when the reply does not arrive', async t => {
  const timeout = new AbortController()
  t.mock.method(AbortSignal, 'timeout', () => timeout.signal)
  const workspaces = workspaceFeed([archivedId])
  const view = renderPage(operationsForAccount(t, false, { workspaces,
    rpc: (_channel, _endpoint, _payload, signal) => pendingRpc(signal),
  }))
  t.after(view.unmount)
  pickArchive(view)
  fireEvent.click(view.getByRole('button', { name: restore }))
  await act(async () => {
    workspaces.replaceArchived([])
    timeout.abort()
  })
  assert.equal(view.queryByText(en.restoreUnconfirmed), null)
  assert.ok(view.getByText(en.restoredDone))
  fireEvent.click(view.getByRole('tab', { name: en.unarchived }))
  assert.ok(view.getByRole('button', { name: `Archive ${title}` }))
})

test('a restore batch keeps its direction and retry selection across tabs', async t => {
  const timeout = new AbortController()
  t.mock.method(AbortSignal, 'timeout', () => sent === 0 ? timeout.signal : new AbortController().signal)
  const workspaces = workspaceFeed([archivedId, 'second'])
  let sent = 0
  const rpc = t.mock.fn(async (_channel, _endpoint, _payload, signal) => {
    if (++sent === 1) return pendingRpc(signal)
    workspaces.replaceArchived([archivedId])
    return { ok: true, value: { archivedSessionIds: [archivedId] } }
  })
  const view = renderPage(operationsForAccount(t, true, { workspaces, rpc,
    rows: { [archivedId]: title, second: 'Second thread', current: 'Current thread' },
  }))
  t.after(view.unmount)
  pickArchive(view)
  fireEvent.click(view.getByRole('button', { name: en.multiSelect }))
  fireEvent.click(view.getByRole('checkbox', { name: en.selectAll }))
  fireEvent.click(view.getByRole('button', { name: 'Restore 2 selected sessions' }))
  fireEvent.click(view.getByRole('tab', { name: en.unarchived }))
  assert.equal(rpc.mock.callCount(), 1)
  assert.equal(view.queryByRole('checkbox', { name: en.selectAll }), null)

  await act(async () => timeout.abort())
  assert.deepEqual(rpc.mock.calls.map(({ arguments: [, endpoint, body] }) => [
    endpoint, body.args.request.sessionId,
  ]), [['workspace/unarchiveSession', archivedId], ['workspace/unarchiveSession', 'second']])
  assert.ok(view.getByRole('button', { name: 'Archive Second thread' }))
  pickArchive(view)
  assert.equal(view.getByRole('checkbox', { name: `Select ${title}` }).checked, true)
  assert.ok(view.getByRole('button', { name: 'Restore 1 selected sessions' }))
})

test('a malformed successful carrier response cannot confirm a restore', async t => {
  const operations = operationsForAccount(t, true, {
    rpc: async () => ({ ok: true, value: { archivedSessionIds: [42] } }),
  })
  await assert.rejects(operations.change('restore', archivedId), { code: 'data-management/result-unconfirmed' })
})
