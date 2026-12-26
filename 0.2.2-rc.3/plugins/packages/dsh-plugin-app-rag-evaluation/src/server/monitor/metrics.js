import { z } from 'zod'

export const kinds = ['search', 'index', 'read']
const readSources = ['tool', 'preview', 'generation', 'report', 'plugin']
const searchStages = ['scope', 'text', 'embedding', 'vector', 'fusion', 'hydrate', 'rerank', 'finalize']
const elapsed = z.number().nonnegative()
const count = z.int().nonnegative()
const fields = (names, type) => z.object(Object.fromEntries(names.map(name => [name, type])))
const base = z.object({
  requestId: z.uuid(),
  timestamp: z.iso.datetime({ precision: 3 }),
  durationMs: elapsed,
  libraryId: z.uuid().optional(),
  status: z.enum(['success', 'degraded', 'failed', 'cancelled']),
})

// These projections are also the storage schema. Unknown fields on the event,
// including fields added by future RAG versions, must never reach persistence.
const record = z.discriminatedUnion('kind', [
  base.extend({
    kind: z.literal('search'),
    source: z.enum(['web', 'tool', 'evaluation']),
    characters: count.optional(),
    scope: z.enum(['library', 'filtered', 'enabled']),
    mode: z.enum(['text', 'vector', 'hybrid']).optional(),
    dimension: count.optional(),
    stage: z.enum(searchStages),
    timingsMs: fields(searchStages, elapsed),
    counts: fields(['text', 'vector', 'fusion', 'rerank', 'returned'], count),
    degraded: z.array(z.enum(searchStages)).max(searchStages.length),
  }),
  base.extend({
    kind: z.literal('index'),
    source: z.enum(['import', 'background']),
    stage: z.enum(['prepare', 'loadChunks', 'read', 'parse', 'chunk', 'saveText', 'saveChunks',
      'connect', 'register', 'embedding', 'vector', 'publish', 'superseded']),
    strategy: z.enum(['fixed', 'recursive', 'parent-child', 'separator', 'token', 'semantic', 'structure']).optional(),
    dimension: count.optional(),
    chunks: count.optional(),
    vectors: count.optional(),
    reusedChunks: z.boolean().optional(),
  }),
  base.extend({
    kind: z.literal('read'),
    source: z.enum(readSources),
    stage: z.enum(['authorize', 'read']),
    characters: count.optional(),
    hasMore: z.boolean().optional(),
  }),
])

export const batchSize = 100
export const domainSpec = {
  name: 'ui_rag_monitor',
  version: 1,
  layout: 'per-record',
  tables: { events: { valueSchema: z.array(record).max(batchSize) } },
}

export function project(kind, event) {
  if (event?.version !== 1) return
  const input = { ...event, kind }
  if (kind === 'search') {
    input.mode = event.config?.mode
    input.dimension = event.config?.dimension
    if (event.status === 'success' && event.degraded?.length) input.status = 'degraded'
  }
  return record.safeParse(input).data
}

const hour = 3600000
const windows = { '1h': hour, '24h': 24 * hour, '7d': 168 * hour }
export const retention = windows['7d']
const pageNumber = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().positive())
const parameters = z.strictObject({
  libraryId: z.uuid().optional(),
  kind: z.enum(kinds).default('search'),
  source: z.enum(['all', 'aiSearch', ...readSources]).optional(),
  window: z.enum(Object.keys(windows)).default('24h'),
  status: z.enum(['all', ...base.shape.status.options]).default('all'),
  page: pageNumber.default(1),
  pageSize: pageNumber.pipe(count.max(100)).default(50),
})

export function parseQuery(searchParams) {
  const input = Object.fromEntries(searchParams)
  if (Object.keys(input).length !== searchParams.size) return
  if (input.source !== undefined && input.kind !== 'read') return
  return parameters.safeParse(input).data
}

// A tool search that returned passages is also a read. Keep one journal entry,
// one request ID and the same access scope in both views.
function returnedPassages(item) {
  return item.kind === 'search' && item.source === 'tool' && item.counts.returned > 0 &&
    (item.status === 'success' || item.status === 'degraded')
}

function activity({ libraryId, ...item }, kind) {
  if (item.source !== 'tool') return item
  if (item.kind === 'read') return { ...item, tool: 'rag_read' }
  if (kind === 'read') return { ...item, kind, source: 'aiSearch', tool: 'rag_search', hasMore: false }
  return { ...item, tool: 'rag_search' }
}

export function report(records, { kind, window, libraryId, source = 'all', status, page, pageSize }, now = Date.now()) {
  const from = new Date(now - windows[window]).toISOString()
  const summary = { total: 0, success: 0, degraded: 0, failed: 0, cancelled: 0, averageMs: 0, p95Ms: 0 }
  const durations = [], selected = []
  let sum = 0
  for (const item of records) {
    if (item.timestamp < from || (libraryId && item.libraryId !== libraryId)) continue
    const passageRead = kind === 'read' && returnedPassages(item)
    if (item.kind !== kind && !passageRead) continue
    if (source !== 'all' && (passageRead ? 'aiSearch' : item.source) !== source) continue
    summary.total++
    summary[item.status]++
    sum += item.durationMs
    durations.push(item.durationMs)
    if (status === 'all' || status === item.status) selected.push(item)
  }
  if (durations.length) {
    durations.sort((a, b) => a - b)
    summary.averageMs = Math.round(sum / durations.length * 100) / 100
    summary.p95Ms = durations[Math.ceil(durations.length * 0.95) - 1]
  }

  selected.reverse().sort((a, b) => a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0)
  const total = selected.length
  const current = Math.min(page, Math.max(1, Math.ceil(total / pageSize)))
  const events = selected.slice((current - 1) * pageSize, current * pageSize)
    .map(item => activity(item, kind))
  return { page: current, pageSize, total, summary, events }
}
