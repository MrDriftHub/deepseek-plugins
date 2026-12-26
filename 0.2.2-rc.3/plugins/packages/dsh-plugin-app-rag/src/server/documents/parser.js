import { Worker } from 'node:worker_threads'
import { defaultChunking, importFailure, RagError, requireValue } from '../contracts/state.js'
import { cleaningDraft } from './cleaning.js'

export function previewCleaning(input, sample, signal) {
  requireValue(typeof sample === 'string' && sample.length > 0 && sample.length <= 4000 && sample.isWellFormed(),
    400, '请输入不超过 4000 个字符的样本文本')
  return runParser('sample.txt', [], signal, { sample, cleaning: cleaningDraft(input) })
}

// Parsing a large or malformed office document cannot occupy the Host event loop.
export async function parseDocument(name, bytes, signal, chunking = defaultChunking, embedSentences) {
  const parts = await runParser(name, bytes, signal, { chunking })
  return finishChunks(parts, chunking, embedSentences, signal)
}

export async function parseForIndex(name, bytes, signal, chunking, embedSentences) {
  const { chunks, parsedText } = await runParser(name, bytes, signal, { chunking, includeText: true })
  return { chunks: await finishChunks(chunks, chunking, embedSentences, signal), parsedText }
}

async function finishChunks(parts, chunking, embedSentences, signal) {
  if (chunking.strategy !== 'semantic') return parts
  const { semanticChunks } = await import('./chunking.js')
  try { return await semanticChunks(parts, chunking, embedSentences, signal) }
  catch (error) { throw importFailure('语义分块', error) }
}

export function renderDocument(name, bytes, signal) {
  return runParser(name, bytes, signal, { preview: true })
}

async function runParser(name, bytes, signal, options) {
  signal.throwIfAborted()
  const copy = Uint8Array.from(bytes)
  const worker = new Worker(new URL('./parse-worker.js', import.meta.url), {
    workerData: { name, bytes: copy, ...options },
    transferList: [copy.buffer],
    resourceLimits: { maxOldGenerationSizeMb: 256, stackSizeMb: 4 },
  })
  return new Promise((resolve, reject) => {
    let finished = false
    let cleaningTimer
    function finish(error, value) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      clearTimeout(cleaningTimer)
      signal.removeEventListener('abort', abort)
      void worker.terminate()
      if (error) reject(error)
      else resolve(value)
    }
    const abort = () => finish(new RagError(409, '解析已中断'))
    const timer = setTimeout(() => finish(new RagError(422, '文档解析超时')), 45000)
    signal.addEventListener('abort', abort, { once: true })
    worker.on('message', (result) => {
      if (result.cleaning === true) {
        cleaningTimer = setTimeout(() => finish(importFailure('文本清洗',
          new RagError(422, '清洗超时，请简化正则规则'))), 3000)
        return
      }
      if (result.cleaning === false) return clearTimeout(cleaningTimer)
      if (result.value !== undefined) finish(null, result.value)
      else finish(importFailure(result.stage, new RagError(422, result.error)))
    })
    worker.once('error', () => finish(new RagError(422, '文档解析失败')))
    worker.once('exit', () => finish(new RagError(422, '文档解析中断')))
  })
}
