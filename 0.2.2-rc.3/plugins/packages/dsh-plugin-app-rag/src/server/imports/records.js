import { newId } from '../contracts/state.js'
import { ARCHIVE_EXPANDED_LIMIT } from './formats.js'

export const day = 24 * 60 * 60 * 1000
export const queueKey = (job) => job.libraryId + '_' + job.authorId
export const active = (status) => status === 'queued' || status === 'processing'
export const movable = (status) => status === 'queued' || status === 'failed'

export function tasks(job) {
  if (job.status !== 'expanded') return [{ id: job.id, job, status: job.status }]
  return job.entries.map((entry) => ({
    job, entry, id: job.kind === 'document' ? job.id : entry.docId,
    status: entry.state === 'pending' ? 'queued' : entry.state === 'saved' ? 'finished' : entry.state,
  }))
}

export function canRetry(task, time = Date.now()) {
  const record = task.entry || task.job
  return task.status === 'failed' && record.retryable === true && (record.attempts || 1) < 3 &&
    (record.stored || (record.completedAt || task.job.updated) + day > time)
}

export function needsBytes(task, time) {
  return !task.entry?.stored && (active(task.status) || canRetry(task, time))
}

export function stagingBytes(job) {
  if (job.status !== 'expanded') return job.staged ? job.size + (job.kind === 'archive' ? ARCHIVE_EXPANDED_LIMIT : 0) : 0
  return tasks(job).reduce((sum, task) => sum + (needsBytes(task) ? (task.entry.size ?? job.size) : 0), 0)
}

export function compareTasks(a, b) {
  return a.job.created - b.job.created || a.job.id.localeCompare(b.job.id) ||
    (a.entry?.ordinal ?? 0) - (b.entry?.ordinal ?? 0)
}

// Preserve old reservations: a document may have committed just before the old Host stopped.
export function upgradeJob(job) {
  if (job.fileQueue) return job
  const base = { ...job, fileQueue: true }
  if (job.status === 'removed') return base
  const entries = job.entries.map((entry) => ({
    ...entry, docId: entry.docId || newId(), attempts: job.attempts,
    completedAt: ['failed', 'saved', 'skipped'].includes(entry.state) ? job.updated : undefined,
  }))
  if (job.kind === 'document') {
    const entry = entries[0] || { ordinal: 0, name: job.name, docId: newId() }
    const state = active(job.status) ? 'pending' : job.status === 'finished' || entry.state === 'saved' ? 'saved' : 'failed'
    return { ...base, status: 'expanded', entries: [{
      ...entry, state, size: job.size, attempts: job.attempts, message: entry.message || job.message,
      retryable: job.staged && (entry.retryable ?? job.retryable),
      completedAt: state === 'pending' ? undefined : job.updated,
    }] }
  }
  if (job.staged && (active(job.status) || (job.status === 'failed' && entries.some((entry) => entry.retryable)))) {
    // Recover the member bytes first. A failed member still needs an explicit retry afterwards.
    if (job.status === 'queued') {
      for (const entry of entries) if (entry.retryable) entry.state = 'pending'
    }
    return { ...base, status: 'queued', entries }
  }
  if (job.status === 'failed' && (!entries.length || (job.retryable && job.staged))) {
    return { ...base, entries, completedAt: job.updated }
  }
  for (const entry of entries) {
    if (entry.state !== 'saved') Object.assign(entry, { state: 'failed', retryable: false, completedAt: job.updated })
  }
  return { ...base, status: 'expanded', staged: false, entries }
}
