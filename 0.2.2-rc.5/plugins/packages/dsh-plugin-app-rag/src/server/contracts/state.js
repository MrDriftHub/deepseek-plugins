import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { cleaningSchema, defaultCleaning } from '../documents/cleaning.js'
import { DOCUMENT_LIMIT, documentTypes, unsupportedFormat } from '../imports/formats.js'
import { RagError, choice, requireValue, string } from './validation.js'

export { RagError, choice, requireValue, string }
// Carry the innermost failing operation through nested import and index steps.
export class ImportFailure extends RagError {}
export function importFailure(stage, error) {
  if (error instanceof ImportFailure) return error
  const detail = error instanceof RagError ? '：' + error.message : ''
  const failure = new ImportFailure(error instanceof RagError ? error.status : 503, stage + '失败' + detail)
  failure.stage = stage
  return failure
}
export const visibilityOf = (value) => choice(value, ['private', 'public'], '可见范围')
export const ownerOf = (record) => record.ownerId ?? record.authorId
export const canRead = (record, userId) =>
  !!record && record.retiredAt === undefined && (record.visibility === 'public' || ownerOf(record) === userId)
export const missing = () => {
  throw new RagError(404, '内容不存在或无权访问')
}
export const now = () => new Date().toISOString()
export const newId = randomUUID
export const MAX_BYTES = DOCUMENT_LIMIT
export const types = documentTypes
export function fileName(value) {
  const name = string(value, 180, '文件名')
  requireValue(!/[\\/\u0000-\u001f\u007f]/u.test(name), 400, '文件名无效')
  requireValue(Object.hasOwn(types, extension(name)), 415, unsupportedFormat(name))
  return name
}
export const extension = (name) => name.split('.').pop().toLowerCase()
const id = z.string().uuid(),
  word = z.string(),
  visibility = z.enum(['private', 'public'])
export const defaultChunking = { strategy: 'recursive', size: 800, overlap: 100 }
const chunkSize = z.number().int().min(16).max(8192)
const overlap = z.number().int().min(0)
export const chunkingSchema = z
  .discriminatedUnion('strategy', [
    z.object({ strategy: z.literal('parent-child'), size: chunkSize, overlap, childSize: chunkSize, childOverlap: overlap }),
    ...['recursive', 'fixed'].map((strategy) =>
      z.object({ strategy: z.literal(strategy), size: chunkSize, overlap }),
    ),
    z.object({
      strategy: z.literal('separator'),
      size: chunkSize,
      overlap,
      separator: z.string().min(1).max(64),
    }),
    z.object({
      strategy: z.literal('token'),
      size: chunkSize,
      overlap,
      encoding: z.enum(['cl100k_base', 'o200k_base']),
    }),
    z.object({ strategy: z.literal('structure'), size: chunkSize }),
    z.object({ strategy: z.literal('semantic'), size: chunkSize, threshold: z.number().min(0).max(1) }),
  ])
  .refine(v => v.strategy !== 'parent-child' || (v.childSize < v.size && v.childOverlap < v.childSize),
    '子块长度须小于父块长度，子块重叠须小于子块长度')
  .refine((v) => !('overlap' in v) || v.overlap < v.size, '重叠长度须小于最大分块长度')
// Queued uploads and rebuilds carry their own immutable processing plan.
// A plan from an older release has no cleaning stage.
const planSchema = chunkingSchema.and(z.object({ cleaning: cleaningSchema.optional() }))
export function indexingPlan(settings) {
  return { ...(settings.chunking ?? defaultChunking), cleaning: settings.cleaning ?? defaultCleaning }
}
const author = {
  id,
  authorId: word,
  author: word,
  ownerId: word.optional(),
  retiredAt: z.number().optional(),
  retirementRevision: z.number().int().positive().optional(),
  visibility,
  updated: word,
}
const library = z.object({
  ...author,
  name: word,
  description: word,
  closing: z.boolean().optional(),
  deleting: z.boolean().optional(),
  rebuildJob: z
    .object({ chunking: planSchema, targets: z.array(z.object({ id, generation: id })) })
    .optional(),
})
const section = z.object({ text: word, locator: word, page: z.number().optional(),
  stats: z.object({
    totalCharacters: z.int().nonnegative(), totalLines: z.int().nonnegative(), totalChunks: z.int().nonnegative(),
    chunkCharacters: z.int().nonnegative(), startLine: z.int().positive().optional(), endLine: z.int().positive().optional(),
  }).optional(),
  role: z.enum(['parent','child']).optional(), parentOrdinal: z.number().int().nonnegative().optional(),
  start: z.number().int().nonnegative().optional(), end: z.number().int().nonnegative().optional() })
const doc = z.object({
  ...author,
  libraryId: id,
  name: word,
  size: z.number(),
  parsedText: z.string().optional(),
  digest: word,
  status: z.enum(['uploading', 'queued', 'indexing', 'ready', 'failed', 'moving', 'deleting', 'archived']),
  storage: z.enum(['managed', 'ssh']).optional(),
  sshHome: word.optional(),
  published: z.boolean().optional(),
  message: word.optional(),
  target: visibility.optional(),
  generation: id.optional(),
  indexKey: word.optional(),
  pending: word.optional(),
  chunking: planSchema.optional(),
  importId: id.optional(),
  rebuild: z.object({ generation: id, chunking: planSchema }).optional(),
})
const importEntry = z.object({
  ordinal: z.number().int().nonnegative(),
  name: word,
  state: z.enum(['pending', 'processing', 'saved', 'skipped', 'failed', 'removed']),
  docId: id.optional(),
  stored: z.boolean().optional(),
  discardDocument: z.boolean().optional(),
  message: word.optional(),
  retryable: z.boolean().optional(),
  attempts: z.number().int().positive().optional(),
  size: z.number().int().nonnegative().optional(),
  completedAt: z.number().optional(),
})
const importJob = z.object({
  id,
  libraryId: id,
  authorId: word,
  author: word,
  visibility,
  name: word,
  kind: z.enum(['document', 'archive']),
  status: z.enum(['queued', 'processing', 'expanded', 'finished', 'failed', 'removed']),
  fileQueue: z.boolean().optional(),
  scopedUpload: z.boolean().optional(),
  origin: z.enum(['local', 'workspace']).optional(),
  completedAt: z.number().optional(),
  size: z.number().int().positive(),
  staged: z.boolean(),
  created: z.number(),
  updated: z.number(),
  attempts: z.number().int().positive(),
  chunking: planSchema,
  entries: z.array(importEntry),
  message: word.optional(),
  retryable: z.boolean().optional(),
})
export const defaultRerank = { provider: 'siliconflow', model: '', address: '', secret: '' }
export const rerankProviders = ['bailian', 'siliconflow', 'ollama', 'custom']
const rerankSchema = z.object({
  // Accept previously stored records without exposing obsolete presets to new clients.
  provider: z.enum([...rerankProviders, 'jina', 'cohere']),
  model: word,
  address: word,
  secret: word,
})
export const promptSchema = z.object({
  text: z.string().max(4000).regex(/^[^\0]*$/).trim(),
})
const modelFields = z.object({
  address: word,
  model: word,
  dimension: z.number(),
  profile: word.optional(),
  secret: word,
})
export const embeddingModelSchema = z.discriminatedUnion('provider', [
  modelFields.extend({
    provider: z.literal('openai'),
    // LangChain JS accepts text directly. Keep this policy local to the plugin.
    check_embedding_ctx_length: z.literal(false).default(false),
  }),
  modelFields.extend({ provider: z.literal('ollama') }),
])
export const defaults = {
  cleaning: defaultCleaning,
  prompt: { text: '' },
  chunking: defaultChunking,
  rerank: defaultRerank,
  model: embeddingModelSchema.parse({ provider: 'openai', address: '', model: '', dimension: 0, secret: '' }),
  store: { engine: 'pgvector', address: '', index: 'hnsw', metric: 'cosine', secret: '' },
  retrieval: {
    mode: 'hybrid',
    vectorCandidates: 30,
    textCandidates: 30,
    readMaxCharacters: 6000,
    limit: 6,
    fusion: 'rrf',
    vectorWeight: 50,
  },
}
const settings = z.object({
  originalStorage: z.enum(['managed', 'ssh']).optional(),
  prompt: promptSchema.default(defaults.prompt),
  cleaning: cleaningSchema.default(defaultCleaning),
  chunking: chunkingSchema.default(defaultChunking),
  rerank: rerankSchema.default(defaultRerank),
  namespace: id.nullable(),
  chunkStorage: z.string().min(1).optional(),
  catalogStorage: z.string().min(1).optional(),
  routeToken: id.optional(),
  revision: word,
  model: embeddingModelSchema,
  modelSwitch: z.object({
    id, model: embeddingModelSchema,
    status: z.enum(['building', 'verifying', 'failed']),
    total: z.int().nonnegative(), completed: z.int().nonnegative(), failed: z.int().nonnegative(),
    message: word.optional(),
  }).optional(),
  pendingKeyCleanup: z.array(word).optional(),
  publishingModel: id.optional(),
  store: z.object({
    engine: word,
    address: word,
    index: word,
    metric: word,
    schema: word.optional(),
    destination: word.optional(),
    secret: word,
  }),
  retrieval: z.object({
    mode: z.enum(['hybrid', 'vector', 'text']),
    vectorCandidates: z.number(),
    textCandidates: z.number(),
    readMaxCharacters: z.int().min(1).max(100000).default(6000),
    limit: z.number(),
    fusion: z.enum(['rrf', 'weighted-rrf']),
    vectorWeight: z.number().min(0).max(100).default(50),
  }),
})
// Persist only a cleanup intent alongside publication. A restart between the
// settings commit and the catalog update must not orphan the former credential.
export function retireModelKey(config, secret) {
  if (!secret || secret === config.model.secret || secret === config.modelSwitch?.model.secret) return config
  return { ...config, pendingKeyCleanup: [...new Set([...(config.pendingKeyCleanup ?? []), secret])] }
}
// Read legacy fields only at the storage boundary. Rewrite them before any
// cleanup attempt, even if the credential service is temporarily unavailable.
const storedSettings = settings.extend({
  modelRollback: z.object({ model: z.object({ secret: word }) }).optional(),
  modelSwitch: settings.shape.modelSwitch.unwrap().extend({ rollback: z.boolean().optional() }).optional(),
})
// One writer per mounted domain in a central Host. Readers see only durably published records.
export const rows = (table) => Array.from(table.entries(), (entry) => entry[1])
export const generationOf = (doc) => doc.generation || doc.id
export const safeError = (e) => (e instanceof RagError ? e.message : '处理失败，请检查文件服务后重试')

export class WriteQueue {
  tail = Promise.resolve()
  run(fn) {
    const next = this.tail.then(fn)
    this.tail = next.catch(() => {})
    return next
  }
}

export { id, word, library, doc, section, importJob, settings, storedSettings }
