import { recover } from './exceptions.js'
import { auditRepository } from './audit.js'
import { trajectory } from './trajectory.js'
import { loadSettings, saveSettings, prune } from './settings.js'
import { record } from './events.js'
import { hitDetail, hits, read } from './reports.js'
import { recordRuntime, readPlatform, readTokens } from './metrics.js'

export function repository(db) {
  let reader
  return Object.freeze({
    scope: db.scope,
    audit: auditRepository(db),
    get trajectory() { return reader ??= trajectory(db) },
    close: () => db.close(),
    poolStats() {
      const { totalCount, idleCount, waitingCount } = db.source.pool
      return { totalCount, idleCount, waitingCount }
    },
    loadSettings: owner => loadSettings(db, owner),
    saveSettings: (change, authorized) => saveSettings(db, change, authorized),
    prune: (retention, before) => prune(db, retention, before),
    recover: input => recover(db, input),
    record: event => record(db, event),
    hitDetail: query => hitDetail(db, query),
    hits: query => hits(db, query),
    read: query => read(db, query),
    recordRuntime: sample => recordRuntime(db, sample),
    readPlatform: query => readPlatform(db, query),
    readTokens: query => readTokens(db, query),
  })
}
