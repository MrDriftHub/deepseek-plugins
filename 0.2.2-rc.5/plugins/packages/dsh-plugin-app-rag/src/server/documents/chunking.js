import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters'
import { RagError, requireValue } from '../contracts/state.js'

const sizeOf = (text) => Array.from(text).length
const separators = ['\n\n', '\n', '。', '！', '？', '；', '，', ' ', '']
const chunkLimit = 4000

// LangChain's final character fallback normally splits UTF-16 code units.
class UnicodeRecursiveSplitter extends RecursiveCharacterTextSplitter {
  splitOnSeparator(text, separator) {
    return separator ? super.splitOnSeparator(text, separator) : Array.from(text)
  }
}

function* fixedWindows(text, size, overlap, base = 0) {
  const chars = Array.from(text)
  let position = base
  for (let start = 0; start < chars.length; start += size - overlap) {
    const body = chars.slice(start, start + size).join('')
    yield { text: body, start: position }
    if (start + size >= chars.length) break
    position += overlap ? chars.slice(start, start + size - overlap).join('').length : body.length
  }
}

function* bySeparator(text, config) {
  const delimiter = config.separator.replace(/\\(n|t|\\)/g, (_, ch) => ({ n: '\n', t: '\t', '\\': '\\' })[ch])
  let start = 0
  while (start < text.length) {
    const next = text.indexOf(delimiter, start)
    const end = next < 0 ? text.length : next + delimiter.length
    yield* fixedWindows(text.slice(start, end), config.size, config.overlap, start)
    start = end
  }
}

async function localEncoder(encoding) {
  const { Tiktoken } = await import('js-tiktoken/lite')
  const ranks =
    encoding === 'o200k_base'
      ? await import('js-tiktoken/ranks/o200k_base')
      : await import('js-tiktoken/ranks/cl100k_base')
  return new Tiktoken(ranks.default)
}

// Measure windows on complete Unicode characters. Cutting token IDs can split a UTF-8 character.
function* tokenWindows(text, config, encoder) {
  const chars = Array.from(text)
  function fit(max, budget, sample) {
    if (!max || !budget) return 0
    let low = 0,
      high = Math.min(max, budget)
    while (encoder.encode(sample(high), [], []).length <= budget) {
      low = high
      if (high === max) return high
      high = Math.min(max, high * 2)
    }
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2)
      if (encoder.encode(sample(mid), [], []).length <= budget) low = mid
      else high = mid
    }
    return low
  }
  let start = 0, position = 0
  while (start < chars.length) {
    const span = fit(chars.length - start, config.size, (n) => chars.slice(start, start + n).join(''))
    requireValue(span > 0, 422, 'Token 长度不足以容纳一个字符')
    const end = start + span
    yield { text: chars.slice(start, end).join(''), start: position }
    if (end === chars.length) break
    const next = end - fit(span - 1, config.overlap, (n) => chars.slice(end - n, end).join(''))
    position += chars.slice(start, next).join('').length
    start = next
  }
}

export async function splitSections(sections, config) {
  const result = []
  const recursive = new UnicodeRecursiveSplitter({
    chunkSize: config.size,
    chunkOverlap: config.overlap ?? 0,
    lengthFunction: sizeOf,
    separators,
  })
  const encoder = config.strategy === 'token' && (await localEncoder(config.encoding))
  for (const { text, start, ...anchor } of sections) {
    let parts
    switch (config.strategy) {
      case 'fixed':
        parts = fixedWindows(text, config.size, config.overlap)
        break
      case 'separator':
        parts = bySeparator(text, config)
        break
      case 'token':
        parts = tokenWindows(text, config, encoder)
        break
      case 'structure':
        // A heading, page or paragraph is one unit. Only oversized units need subdivision.
        parts = sizeOf(text) <= config.size ? [text] : await recursive.splitText(text)
        break
      default:
        parts = await recursive.splitText(text)
    }
    let cursor = 0
    for (const window of parts) {
      const part = typeof window === 'string' ? window : window.text
      if (!part.trim()) continue
      requireValue(result.length < chunkLimit, 422, '切片过多，请拆分后上传')
      const offset = typeof window === 'string' ? text.indexOf(part, cursor) : window.start
      if (offset >= 0) cursor = offset + part.length
      result.push({ ...anchor, text: part, ...(start !== undefined && offset >= 0
        ? { start: start + offset, end: start + offset + part.length } : {}) })
    }
  }
  return result
}

// Page and heading boundaries take precedence. In plain text, a topic may span paragraphs.
export function semanticUnits(sections, size, plainText) {
  const segmenter = new Intl.Segmenter('zh', { granularity: 'sentence' })
  const units = []
  for (const [index, { text, start, ...anchor }] of sections.entries()) {
    for (const { segment, index: local } of segmenter.segment(text)) {
      for (const { text: part, start: offset } of fixedWindows(segment, size, 0, local)) {
        if (!part.trim()) continue
        requireValue(units.length < 16000, 422, '语义分块句子过多，请拆分后上传')
        units.push({ ...anchor, group: plainText ? 0 : index, text: part,
          ...(start !== undefined ? { start: start + offset, end: start + offset + part.length } : {}) })
      }
    }
  }
  return units
}

function cosine(left, right) {
  let dot = 0,
    a = 0,
    b = 0
  for (let i = 0; i < left.length; i++) {
    dot += left[i] * right[i]
    a += left[i] * left[i]
    b += right[i] * right[i]
  }
  return dot / Math.sqrt(a * b)
}

export async function semanticChunks(units, config, embedSentences, signal) {
  requireValue(typeof embedSentences === 'function', 409, '语义分块需要配置向量模型')
  const chunks = []
  let first,
    previous,
    previousVector,
    text = '',
    length = 0
  function flush() {
    if (!first) return
    if (chunks.length >= chunkLimit) throw new RagError(422, '切片过多，请拆分后上传')
    const locator =
      first.locator === previous.locator ? first.locator : first.locator + ' – ' + previous.locator
    chunks.push({ locator, ...(first.page ? { page: first.page } : {}), text: text.trim(),
      ...(first.start !== undefined ? { start: first.start + text.length - text.trimStart().length,
        end: previous.end - (text.length - text.trimEnd().length) } : {}) })
    first = undefined
    text = ''
    length = 0
  }
  for (let start = 0; start < units.length; start += 32) {
    signal.throwIfAborted()
    const batch = units.slice(start, start + 32)
    const vectors = await embedSentences(batch.map((unit) => unit.text))
    for (const [i, unit] of batch.entries()) {
      const size = sizeOf(unit.text)
      const gap = previous && previous.locator !== unit.locator ? '\n\n' : ''
      if (
        first &&
        (previous.group !== unit.group ||
          size + length + gap.length > config.size ||
          cosine(previousVector, vectors[i]) < config.threshold)
      )
        flush()
      if (first) {
        text += gap
        length += gap.length
      } else first = unit
      text += unit.text
      length += size
      previous = unit
      previousVector = vectors[i]
    }
  }
  flush()
  return chunks
}
