import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { SessionProjectionCache, projectionCacheDomainSpec } from '@deepseek-ai/dsh-session-projection-cache'
import { centralSessionDirectoryKey } from '../lib/central-session-state.js'
import * as adapter from '../lib/session-projection-retirement.js'

test('the original projection cache retains unrelated checkpoints and drains only the retired session', async t => {
  const ctx = new Context()
  const target = header('target')
  const retained = header('retained')
  const records = new Map([
    [target.id, record(target, 'target title')],
    [retained.id, record(retained, 'retained title')],
  ])
  const retired = new Set()
  const puts = []
  let openCount = 0
  let closeCount = 0
  let writes = Promise.resolve()
  const blockedPut = Promise.withResolvers()
  const table = {
    get: id => records.get(id),
    put(id, value) {
      puts.push(id)
      writes = writes.then(async () => {
        if (id === target.id) await blockedPut.promise
        records.set(id, value)
      })
      return writes
    },
    delete(id) {
      const deleting = writes.then(() => records.delete(id))
      writes = deleting.then(() => {})
      return deleting
    },
  }
  t.after(async () => {
    blockedPut.resolve()
    await ctx.fiber.dispose()
    assert.equal(closeCount, 1)
  })
  ctx.provide('storageDomain', {
    async open(spec) {
      assert.equal(spec, projectionCacheDomainSpec)
      openCount++
      return {
        table(name) { assert.equal(name, 'sessions'); return table },
        async close() { await writes; closeCount++ },
      }
    },
  })
  ctx.provide(centralSessionDirectoryKey, { isDeletedOrDeleting: id => retired.has(id) })
  ctx.provide('sessionProjections', {
    checkpoint: session => record(session.header, 'updated title').rows,
    viewCheckpoint: rows => ({ title: rows.title.val }),
  })
  ctx.provide('sessions', { get: () => undefined })

  await ctx.plugin(adapter, { writeEveryEvents: 10, writeIntervalMs: 500 }).await()
  const cache = ctx.get('sessionProjectionCache')
  const retirement = ctx.get(adapter.projectionRetirementKey)
  assert.ok(cache instanceof SessionProjectionCache)
  assert.equal(typeof retirement?.forget, 'function')
  assert.equal(openCount, 1)
  assert.deepEqual(cache.cachedSnapshot(target), { values: { title: 'target title' }, asOfSeq: 2 })
  assert.deepEqual(cache.cachedSnapshot(retained), { values: { title: 'retained title' }, asOfSeq: 2 })

  const targetSession = { id: target.id, header: target, inheritedEventCount: 0 }
  const pending = cache.write(targetSession)
  assert.deepEqual(puts, [target.id])
  retired.add(target.id)
  const forgetting = retirement.forget(target.id)
  await cache.write(targetSession)
  assert.deepEqual(puts, [target.id])

  blockedPut.resolve()
  await pending
  assert.equal(await forgetting, true)
  assert.equal(cache.cachedSnapshot(target), undefined)
  assert.equal(await retirement.forget(target.id), false)
  assert.deepEqual(cache.cachedSnapshot(retained), { values: { title: 'retained title' }, asOfSeq: 2 })
  await cache.write({ id: retained.id, header: retained, inheritedEventCount: 0 })
  assert.deepEqual(cache.cachedSnapshot(retained), { values: { title: 'updated title' }, asOfSeq: 2 })
})

function header(id) {
  return { id, version: SESSION_FORMAT_VERSION, createdAt: 1000, cwd: '/project', isSeeded: false }
}

function record(header, title) {
  return {
    identity: { formatVersion: header.version, createdAt: header.createdAt, cwd: header.cwd, isSeeded: false, inheritedEventCount: 0 },
    rows: { title: { seq: 2, ver: 1, val: title } },
  }
}
