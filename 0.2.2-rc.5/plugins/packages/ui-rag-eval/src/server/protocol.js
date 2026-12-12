import { z } from 'zod'

export class EvaluationError extends Error {
  constructor(status, code) {
    super(code)
    this.code = code
    this.status = status
  }
}
export function ensure(condition, status, code) {
  if (!condition) throw new EvaluationError(status, code)
}

const id = z.uuid()
const mode = z.enum(['text', 'vector', 'hybrid'])
const limit = z.int().min(1).max(50)
const clean = n => z.string().trim().max(n).refine(s => s.isWellFormed() && !s.includes('\0'))
const content = {
  query: clean(1000).refine(Boolean), documentId: id, expected: clean(16000).refine(Boolean),
}
const paging = {
  page: z.int().min(1).default(1), pageSize: z.int().min(1).max(100).default(10),
  keyword: clean(1000).default(''),
}
const filter = z.enum(['all', 'miss', 'error']).default('all')
// libraryId on list/read calls keeps the original single-library API usable.
const operation = (action, fields = {}) => z.strictObject({ action: z.literal(action), libraryId: id.optional(), ...fields })
const ids = z.array(id).nonempty()
const runId = { runId: id }
const strategies = z.enum(['stratified','random','documents','specific','incremental','full','repeat','missed','retry','resume','resample'])
const unique = values => new Set(values).size === values.length
const picks = z.array(id).min(1).max(2000).refine(unique)
const plan = { mode, limit, libraryIds: ids.refine(unique).optional(), strategy: strategies.optional(),
  sampleSize: z.int().positive().max(2147483647).optional(), sourceRunId: id.optional(),
  questionIds: picks.optional(), documentIds: picks.optional() }
const input = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('libraries') }),
  operation('documents', { libraryId: id, ...paging }),
  operation('dashboard', { days: z.union([z.literal(7), z.literal(14), z.literal(30)]).default(14), limit: limit.optional() }),
  operation('questions', paging),
  z.strictObject({ action: z.literal('models') }),
  z.strictObject({ action: z.literal('generation') }),
  z.strictObject({ action: z.literal('reviewGeneration'), jobId: id }),
  z.strictObject({ action: z.literal('dismissGeneration'), jobId: id }),
  operation('generate', { prompt: clean(4000).optional(), background: z.literal(true).optional(), libraryId: id, documentId: id, count: z.int().min(1).max(30),
    provider: clean(256).refine(Boolean), model: clean(256).refine(Boolean) }),
  operation('saveGenerated', { jobId: id.optional(), libraryId: id, documentId: id, items: z.array(z.strictObject({
    query: content.query, chunkId: z.string().regex(/^[a-f0-9-]{36}\/(0|[1-9]\d{0,8})$/),
  })).min(1).max(30) }),
  operation('save', { libraryId: id, ...content, id: id.optional(), revision: id.optional() }),
  operation('remove', { id, revision: id }),
  operation('run', { ...plan, expectedCount: z.int().positive().optional() }),
  z.strictObject({ action: z.literal('estimate'), ...plan }),
  z.strictObject({ action: z.literal('candidates'), libraryIds: ids.refine(unique).optional(),
    strategy: z.enum(['specific','documents']), ...paging }),
  operation('cancel', runId),
  operation('removeRun', runId),
  operation('tasks', paging),
  operation('report', { ...paging, runId: id.optional(), filter }),
  operation('detail', { ...runId, keyword: paging.keyword, filter, index: z.int().nonnegative() }),
])

export function validate(value) {
  const result = input.safeParse(value)
  ensure(result.success, 400, 'invalid')
  const v = result.data
  if (v.action === 'run' || v.action === 'estimate') {
    ensure(!v.libraryId || (!v.libraryIds && !v.strategy), 400, 'invalid')
    ensure(v.action === 'run' || v.strategy, 400, 'invalid')
    ensure((v.strategy === 'specific') === !!v.questionIds && (v.strategy === 'documents') === !!v.documentIds &&
      ['stratified','random'].includes(v.strategy) === !!v.sampleSize &&
      ['repeat','missed','retry','resume','resample'].includes(v.strategy) === !!v.sourceRunId &&
      !(v.sourceRunId && v.libraryIds), 400, 'invalid')
  }
  return result.data
}

const identity = { id, owner: z.string().min(1) }
const snapshot = z.strictObject({ ...content, id: id.optional(), revision: id.optional(), libraryId: id })
const item = z.strictObject({
  sourceGeneration: z.string().optional(),
  questionId: id.optional(), questionRevision: id.optional(),
  ...content, libraryId: id.optional(), ms: z.int().nonnegative(), rank: z.int().nonnegative(),
  error: z.enum(['unavailable', 'index', 'search', 'timeout']).optional(),
  degraded: z.array(z.enum(['embedding', 'vector', 'rerank'])),
  hits: z.array(z.strictObject({ libraryId: id.optional(), documentId: id, chunkId: z.string() })).max(50),
})
// Store user-entered references and opaque chunk IDs. Retrieved text, file
// names, model credentials and browser sessions do not belong to this domain.
export const domainSpec = {
  name: 'ui_rag_eval', version: 1, layout: 'per-record',
  global: { schema: z.object({ routeToken: id.optional(), relational: z.boolean().optional() }), initial: {} },
  tables: {
    questions: { valueSchema: z.strictObject({
      ...identity, libraryId: id, ...content, revision: id, created: z.number(),
    }) },
    runs: { valueSchema: z.strictObject({
      ...identity, libraryId: id.optional(), // Single-library records from earlier releases.
      scope: z.strictObject({ kind: z.enum(['enabled', 'selected']), libraryIds: ids }).optional(),
      started: z.number(), mode, limit, rerank: z.boolean(),
      total: z.int().positive(), rows: z.array(item), snapshots: z.array(snapshot).optional(),
      strategy: strategies.optional(), eligible: z.int().nonnegative().optional(), requested: z.int().positive().optional(),
      seed: id.optional(), sourceRunId: id.optional(), targeted: z.boolean().optional(), configRevision: z.string().optional(),
      status: z.enum(['running', 'completed', 'partial', 'failed', 'cancelled', 'interrupted', 'changed']),
    }) },
  },
}

export function paginate(rows, { page, pageSize }) {
  page = Math.min(page, Math.max(1, Math.ceil(rows.length / pageSize)))
  return { total: rows.length, page, pageSize, items: rows.slice((page - 1) * pageSize, page * pageSize) }
}
export const matches = (text, keyword) => text.toLowerCase().includes(keyword.toLowerCase())
export const inScope = (row, scope) => row && row.owner === scope.owner && (!scope.libraryId || row.libraryId === scope.libraryId)
export const documentKey = row => row.libraryId + '/' + row.documentId
export function selected(rows, { keyword, filter }, docs) {
  return rows.filter(row => (!filter || filter === 'all' ||
    (filter === 'error' ? !!row.error : !row.error && !row.rank)) &&
    (!keyword || matches(row.query, keyword) || matches(row.expected, keyword) ||
      matches(docs.get(documentKey(row)) ?? '', keyword)))
}
// Keep only IDs in storage. Re-resolve names and redact revoked libraries
// even for a scope that was valid when a historical task began.
export function scopeView(run, libraries) {
  const { kind, libraryIds } = run.scope ?? { kind: 'selected', libraryIds: [run.libraryId] }
  const visible = []
  for (const id of libraryIds) {
    const library = libraries.get(id)
    if (library) visible.push({ id, name: library.name })
  }
  return { kind, libraries: visible, unavailable: libraryIds.length - visible.length }
}

export function summary(run, libraries) {
  const { id, started, mode, limit, rerank, total, status, rows } = run
  let hits = 0, errors = 0, duration = 0, degraded = 0
  for (const row of rows) {
    if (row.error) { errors++; continue }
    hits += Number(row.rank > 0)
    degraded += Number(row.degraded.length > 0)
    duration += row.ms
  }
  const done = run.tally?.done ?? rows.length
  if (run.tally) ({ hits, errors, duration, degraded } = run.tally)
  const evaluated = done - errors
  return { id, started, mode, limit, rerank, total, status, done, evaluated, hits, errors, degraded,
    strategy: run.strategy ?? 'full', eligible: run.eligible ?? total, requested: run.requested,
    sourceRunId: run.sourceRunId, scope: scopeView(run, libraries),
    average: evaluated ? Math.round(duration / evaluated) : null,
    rate: evaluated ? hits / evaluated : null }
}
