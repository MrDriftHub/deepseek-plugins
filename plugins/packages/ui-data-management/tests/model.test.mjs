import assert from 'node:assert/strict'
import test from 'node:test'
import { buildRows, runSessionBatch } from '../src/client/model.ts'

test('joins account-scoped catalogs in activity order once archived sessions have metadata', () => {
  const workspaces = {
    items: [{ workspaceId: 'project', title: '项目', sessionIds: ['current', 'archived', 'archive-only'] }],
    archivedSessionIds: ['archived', 'archive-only'],
  }
  const sessions = {
    ids: ['archived', 'loose', 'current'],
    byId: {
      current: { title: 'Build report', blank: false, updatedAt: 20 },
      archived: { title: 'Old report', blank: false, updatedAt: 10 },
      loose: { title: 'Independent', blank: false, updatedAt: 30 },
      'retained-fallback': { title: 'Retained locally', blank: false, updatedAt: 40 },
    },
  }
  assert.deepEqual(buildRows(workspaces, sessions).map(row => row.id), ['loose', 'current', 'archived'])
  const rows = buildRows(workspaces, {
    ...sessions,
    ids: [...sessions.ids, 'archive-only'],
    byId: { ...sessions.byId, 'archive-only': { title: 'Older report', blank: false, updatedAt: 5 } },
  })
  assert.deepEqual(rows.map(row => row.id), ['loose', 'current', 'archived', 'archive-only'])
  assert.equal(rows[3].workspaceTitle, '项目')
  assert.equal(rows[3].updatedAt, 5)
  assert.deepEqual(rows.filter(row => row.archived).map(row => row.id), ['archived', 'archive-only'])
  assert.deepEqual(rows.filter(row => !row.archived).map(row => row.id), ['loose', 'current'])
})

test('lists real threads by catalog metadata rather than directory fallback titles', () => {
  const workspaces = { items: [], archivedSessionIds: ['archived-blank', 'archived-subagent'] }
  const sessions = {
    ids: ['blank', 'subagent', 'untitled', 'named-default', 'archive-metadata-pending'],
    byId: {
      blank: { displayTitle: 'default', blank: true, updatedAt: 30, retainedBy: { mainView: 1 } },
      subagent: { displayTitle: 'default', blank: false, origin: 'subagent', updatedAt: 25 },
      untitled: { displayTitle: 'default', blank: false, updatedAt: 20 },
      'named-default': { title: ' default ', displayTitle: ' default ', blank: false, updatedAt: 10 },
      'archived-blank': { displayTitle: 'default', blank: true, updatedAt: 5 },
      'archived-subagent': { displayTitle: 'default', blank: false, origin: 'subagent', updatedAt: 4 },
      'archive-metadata-pending': { displayTitle: 'default', updatedAt: 3 },
    },
  }
  assert.deepEqual(buildRows(workspaces, sessions).map(({ id, title }) => [id, title]), [
    ['untitled', undefined],
    ['named-default', 'default'],
  ])
})

test('batch reports each outcome, retries only failed rows and stops dispatching on cancellation', async () => {
  const rows = ['one', 'busy', 'denied'].map(id => ({ id, title: id, archived: false }))
  const called = []
  const results = []
  await runSessionBatch('archive', rows, async (action, id) => {
    called.push([action, id])
    if (id === 'busy') throw { rpcError: { code: 'workspace/session-active' } }
    if (id === 'denied') throw { code: 'remote-access/denied' }
  }, result => results.push(result))
  assert.deepEqual(called, [['archive', 'one'], ['archive', 'busy'], ['archive', 'denied']])
  assert.deepEqual(results.map(({ status, failure }) => [status, failure]), [
    ['succeeded', undefined], ['failed', 'active'], ['failed', 'unavailable'],
  ])

  const retries = []
  const failed = results.filter(result => result.status === 'failed').map(result => result.row)
  await runSessionBatch('archive', failed, async (_action, id) => { retries.push(id) }, () => {})
  assert.deepEqual(retries, ['busy', 'denied'])

  const controller = new AbortController()
  const dispatched = []
  const reported = []
  await runSessionBatch('restore', rows, async (_action, id) => {
    dispatched.push(id)
    controller.abort()
  }, result => reported.push(result), controller.signal)
  assert.deepEqual(dispatched, ['one'])
  assert.deepEqual(reported, [])
})
