import { randomUUID } from 'node:crypto'
import { z } from 'zod'

export class RagError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
export function requireValue(ok, status, message) {
  if (!ok) throw new RagError(status, message)
}
export function string(value, max, label) {
  requireValue(
    typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max,
    400,
    '请检查' + label,
  )
  return value.trim()
}
export function choice(value, options, label) {
  requireValue(options.includes(value), 400, '请检查' + label)
  return value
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
export const MAX_BYTES = 8 * 1024 * 1024
export const types = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/plain; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
}
export function fileName(value) {
  const name = string(value, 180, '文件名')
  requireValue(
    !/[\\/\u0000-\u001f\u007f]/u.test(name) && Object.hasOwn(types, extension(name)),
    415,
    '支持 PDF、DOCX、Markdown 和 TXT',
  )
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
  .refine((v) => !('overlap' in v) || v.overlap < v.size, '重叠长度须小于最大分块长度')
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
  rebuildJob: z
    .object({ chunking: chunkingSchema, targets: z.array(z.object({ id, generation: id })) })
    .optional(),
})
const doc = z.object({
  ...author,
  libraryId: id,
  name: word,
  size: z.number(),
  digest: word,
  status: z.enum(['uploading', 'queued', 'indexing', 'ready', 'failed', 'moving', 'deleting', 'archived']),
  storage: z.literal('managed').optional(),
  message: word.optional(),
  target: visibility.optional(),
  generation: id.optional(),
  indexKey: word.optional(),
  pending: word.optional(),
  chunking: chunkingSchema.optional(),
  rebuild: z.object({ generation: id, chunking: chunkingSchema }).optional(),
})
const section = z.object({ text: word, locator: word, page: z.number().optional() })
export const defaultRerank = { provider: 'custom', model: '', address: '', secret: '' }
const rerankSchema = z.object({
  provider: z.enum(['custom', 'jina', 'cohere']),
  model: word,
  address: word,
  secret: word,
})
export const defaults = {
  chunking: defaultChunking,
  rerank: defaultRerank,
  model: { provider: 'openai', address: '', model: '', dimension: 0, secret: '' },
  store: { engine: 'pgvector', address: '', index: 'hnsw', metric: 'cosine', secret: '' },
  retrieval: {
    mode: 'hybrid',
    vectorCandidates: 30,
    textCandidates: 30,
    limit: 6,
    fusion: 'rrf',
    vectorWeight: 50,
  },
}
const settings = z.object({
  chunking: chunkingSchema.default(defaultChunking),
  rerank: rerankSchema.default(defaultRerank),
  namespace: id.nullable(),
  revision: word,
  model: z.object({
    provider: z.enum(['openai', 'ollama']),
    address: word,
    model: word,
    dimension: z.number(),
    secret: word,
  }),
  store: z.object({
    engine: word,
    address: word,
    index: word,
    metric: word,
    secret: word,
  }),
  retrieval: z.object({
    mode: z.enum(['hybrid', 'vector', 'text']),
    vectorCandidates: z.number(),
    textCandidates: z.number(),
    limit: z.number(),
    fusion: z.enum(['rrf', 'weighted-rrf']),
    vectorWeight: z.number().min(0).max(100).default(50),
  }),
})
export async function openRepository(storage) {
  const domain = await storage.open({
    name: 'ui_rag',
    version: 1,
    layout: 'per-record',
    global: { schema: settings, initial: { namespace: null, revision: '0', ...defaults } },
    tables: {
      libraries: { valueSchema: library },
      documents: { valueSchema: doc },
      chunks: { valueSchema: z.array(section) },
      excluded: { valueSchema: z.array(id) },
      vectors: {
        valueSchema: z.object({
          docId: id,
          generation: id,
          key: word,
          dimension: z.number(),
          store: settings.shape.store,
        }),
      },
    },
  })
  try {
    if (!domain.global.get().namespace)
      await domain.global.set({ ...domain.global.get(), namespace: newId() })
    return {
      settings: domain.global,
      libraries: domain.table('libraries'),
      docs: domain.table('documents'),
      chunks: domain.table('chunks'),
      vectors: domain.table('vectors'),
      excluded: domain.table('excluded'),
      close: () => domain.close(),
    }
  } catch (e) {
    await domain.close()
    throw e
  }
}
// One writer per mounted domain in a central Host. Readers see only durably published records.
export class WriteQueue {
  tail = Promise.resolve()
  run(fn) {
    const next = this.tail.then(fn)
    this.tail = next.catch(() => {})
    return next
  }
}
