import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import pg from 'pg'
import { PostgresDatabase } from '../lib/database.js'
import { PostgresSessionPersistence } from '../lib/session.js'

const connectionString = process.env.DSH_TEST_POSTGRES_URL

test('permanent purge is scoped, transactional, and survives a provider restart', { skip: !connectionString }, async () => {
  const schema = `test_session_purge_${randomUUID().replaceAll('-', '')}`
  const cleanup = new pg.Client({ connectionString })
  await cleanup.connect()
  let primary
  let otherNamespace

  async function start(namespace) {
    const ctx = new Context()
    const database = new PostgresDatabase({ connectionString, namespace, schema })
    const close = async () => {
      try { await ctx.fiber.dispose() }
      finally { await database.close() }
    }
    try {
      await database.ready
      ctx.provide('postgresPersistence', database)
      const persistence = new PostgresSessionPersistence(ctx)
      await persistence.ready
      return { database, persistence, close }
    } catch (error) {
      await close()
      throw error
    }
  }

  const parentId = SessionId(`parent\0${String.fromCharCode(0xd800)}`)
  const otherId = SessionId('other')
  const childId = SessionId('child')
  const header = (id, parentSession) => ({
    version: SESSION_FORMAT_VERSION, id, createdAt: 123, cwd: '/workspace', isSeeded: false,
    ...(parentSession === undefined ? {} : { parentSession, origin: 'subagent' }),
  })
  const descendants = { code: 'SESSION_PURGE_DESCENDANTS' }
  const busy = { code: 'SESSION_PURGE_BUSY' }

  try {
    primary = await start('primary')
    otherNamespace = await start('other_namespace')
    const { database, persistence } = primary
    const purge = persistence.centralSessionPurge
    assert.equal(purge.version, 1)

    const writer = await persistence.create(header(parentId))
    await writer.append([{ type: 'turn/start', seq: 0, time: 123, data: { turn: 0 } }])
    await assert.rejects(purge.purge(parentId), busy)
    await writer.close()

    const reader = await persistence.open(parentId, 'read')
    await assert.rejects(purge.purge(parentId), busy)
    await reader.close()

    const childCreation = persistence.create(header(childId, parentId))
    await assert.rejects(purge.purge(parentId), error => error.code === busy.code || error.code === descendants.code)
    const childWriter = await childCreation
    await assert.rejects(purge.purge(parentId), descendants)
    await childWriter.flush()
    await childWriter.close()
    await assert.rejects(purge.purge(parentId), descendants)
    await purge.purge(childId)

    const unaffected = await otherNamespace.persistence.create(header(parentId))
    await unaffected.flush()
    await unaffected.close()

    const abort = new AbortController()
    abort.abort()
    await assert.rejects(purge.purge(parentId, abort.signal), { name: 'AbortError' })
    const sessions = database.table('sessions')
    await database.pool.query(`CREATE FUNCTION "${schema}".fail_session_purge() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture forced rollback'; END; $$`)
    await database.pool.query(`CREATE TRIGGER fail_session_purge BEFORE DELETE ON ${sessions} FOR EACH ROW EXECUTE FUNCTION "${schema}".fail_session_purge()`)
    await assert.rejects(purge.purge(parentId), /fixture forced rollback/u)
    assert.equal((await persistence.stat(parentId)).eventCount, 1)
    // A failed deletion rolls back the marker too, allowing valid child creation.
    const childAfterRollback = await persistence.create(header(otherId, parentId))
    await childAfterRollback.close()
    await database.pool.query(`DROP TRIGGER fail_session_purge ON ${sessions}`)

    const deletion = purge.purge(parentId)
    await assert.rejects(persistence.create(header(otherId, parentId)), { name: 'SessionPersistenceNotFoundError' })
    await deletion
    await purge.purge(parentId)
    assert.equal(await persistence.stat(parentId), undefined)
    assert.deepEqual(await persistence.list(), [])
    const primaryEvents = await database.pool.query(`SELECT 1 FROM ${database.table('session_events')} WHERE namespace=$1`, [database.namespace])
    assert.equal(primaryEvents.rowCount, 0)
    assert.ok(await otherNamespace.persistence.stat(parentId))

    await primary.close()
    primary = await start('primary')
    await assert.rejects(primary.persistence.create(header(parentId)), { name: 'SessionAlreadyExistsError' })
    await assert.rejects(primary.persistence.open(parentId, 'read'), { name: 'SessionPersistenceNotFoundError' })
    await assert.rejects(primary.persistence.create(header(otherId, parentId)), { name: 'SessionPersistenceNotFoundError' })
    await primary.persistence.centralSessionPurge.purge(parentId)
    assert.equal(await primary.persistence.stat(parentId), undefined)
  } finally {
    try {
      await Promise.all([primary?.close(), otherNamespace?.close()])
      await cleanup.query(`DROP SCHEMA "${schema}" CASCADE`)
    } finally { await cleanup.end() }
  }
})
