import { parentPort, workerData } from 'node:worker_threads'
import { loadDocuments } from './loaders.js'
import { createCleaner } from './cleaning.js'
import { splitSections, semanticUnits } from './chunking.js'
import { recursiveBody, splitRecursiveBody } from './recursive.js'
import { extension, RagError } from '../contracts/state.js'

const config = workerData.chunking
let sections = []
let total = 0
function add(raw, locator, page) {
  const text = raw.trim().replace(/\0/g, '')
  if (!text) return
  total += text.length
  if (total > 2_000_000 || sections.length >= 5000) throw new Error('文档文字过多，请拆分后上传')
  sections.push({ text, locator, ...(page ? { page } : {}) })
}
function nodeText(node) {
  if (node.type === 'html' || node.tagName === 'script' || node.tagName === 'style') return ''
  if (typeof node.value === 'string') return node.value
  return (node.children || node.childNodes || []).map(nodeText).join(node.tagName === 'tr' ? '  ' : '')
}
function sectionWriter() {
  let heading = '',
    blocks = [],
    ordinal = 0
  const path = []
  function flush() {
    if (blocks.length) add(blocks.join('\n\n'), heading || '第 ' + ++ordinal + ' 段')
    blocks = []
  }
  return {
    heading(text, level) {
      flush()
      path.length = level - 1
      path[level - 1] = text
      heading = (config.strategy === 'structure' ? path.filter(Boolean).join(' / ') : text).slice(0, 240)
      blocks = [text]
    },
    block(text) {
      blocks.push(text)
      if (!heading || (config.strategy !== 'structure' && blocks.length >= 32)) flush()
    },
    flush,
  }
}
// DocxLoader supplies the body as plain text. Use the same heading markup as the
// reader solely to locate chapter boundaries in that text.
async function wordSections(text, bytes) {
  const { renderMarkup } = await import('../preview/markup.js')
  const { parseFragment } = await import('parse5')
  const blocks = parseFragment(await renderMarkup('document.docx', bytes)).childNodes
  const writer = sectionWriter()
  let cursor = 0, boundary = 0
  const body = end => {
    for (const paragraph of text.slice(boundary, end).split(/\n\s*\n/)) {
      if (paragraph.trim()) writer.block(paragraph.trim())
    }
  }
  for (const block of blocks) {
    const value = nodeText(block).trim()
    if (!value) continue
    const position = text.indexOf(value, cursor)
    if (position < 0) continue
    cursor = position + value.length
    if (/^h[1-6]$/.test(block.tagName)) {
      body(position)
      writer.heading(value, Number(block.tagName.slice(1)))
      boundary = cursor
    }
  }
  body(text.length)
  writer.flush()
}
let stage = '文档解析'
function cleanPages(documents, kind, rules, field = 'pageContent', limit = 2_000_000) {
  stage = '文本清洗'
  parentPort.postMessage({ cleaning: true })
  const clean = createCleaner(rules, kind, limit)
  let before = 0, after = 0, hadText = false, hasText = false
  for (const doc of documents) {
    // Never match across page / record boundaries or drop empty PDF pages.
    before += doc[field].length
    if (before > limit) throw new Error('文档文字过多，请拆分后上传')
    hadText ||= !!doc[field].trim()
    doc[field] = clean(doc[field])
    if (field === 'text') doc.locator = clean(doc.locator).trim().slice(0, 240) || '正文'
    after += doc[field].length
    if (after > limit) throw new RagError(422, '清洗结果过长，请检查正则替换规则')
    hasText ||= !!doc[field].trim()
  }
  if (hadText && !hasText && workerData.sample === undefined)
    throw new RagError(422, '清洗后没有可索引文字，请检查清洗规则')
  parentPort.postMessage({ cleaning: false })
  stage = '文档解析'
}
async function extract(name, bytes) {
  const kind = extension(name)
  const documents = await loadDocuments(kind, bytes)
  const recursive = config.strategy === 'recursive' || config.strategy === 'parent-child'
  // Word heading anchors come from the original markup. Resolve them before
  // transforming text so an edited or removed heading cannot shift the match.
  if (config.cleaning && (kind !== 'docx' || recursive)) cleanPages(documents, kind, config.cleaning)
  if (recursive) {
    const body = await recursiveBody(documents, kind)
    if (!body.text.trim()) throw new Error('没有可索引文字，扫描件需先做 OCR')
    stage = '文本分块'
    const chunks = splitRecursiveBody(body, config, workerData.includeText)
    return workerData.includeText ? { chunks, parsedText: body.text } : chunks
  }
  if (kind === 'pdf') {
    for (const doc of documents) {
      const page = doc.metadata.loc.pageNumber
      const text = doc.pageContent.replace(/[\u2e80-\u2fdf\uf900-\ufaff\u{2f800}-\u{2fa1f}]/gu, c => c.normalize('NFKC'))
      add(text, '第 ' + page + ' 页', page)
    }
  } else if (kind === 'csv') {
    documents.forEach((doc, i) => add(doc.pageContent, '第 ' + (i + 1) + ' 条记录'))
  } else {
    const text = (documents[0]?.pageContent || '').replace(/\r\n?/g, '\n')
    if (kind === 'md') {
      const { fromMarkdown } = await import('mdast-util-from-markdown')
      const writer = sectionWriter()
      for (const node of fromMarkdown(text).children) {
        if (node.type === 'heading') writer.heading(nodeText(node), node.depth)
        else writer.block(text.slice(node.position.start.offset, node.position.end.offset))
      }
      writer.flush()
    } else if (kind === 'docx') {
      await wordSections(text, bytes)
      if (config.cleaning) {
        cleanPages(sections, kind, config.cleaning, 'text')
        sections = sections.filter(section => section.text.trim())
      }
    } else {
      text.split(/\n\s*\n/).forEach((paragraph, i) => add(paragraph, '第 ' + (i + 1) + ' 段'))
    }
  }
  if (!sections.length) throw new Error('没有可索引文字，扫描件需先做 OCR')
  stage = '文本分块'
  let parsedText
  if (workerData.includeText) {
    parsedText = ''
    let page = 1
    for (const section of sections) {
      if (kind === 'pdf') {
        parsedText += '\f'.repeat(section.page - page)
        page = section.page
        section.text = section.text.replaceAll('\f', '\n')
      } else if (parsedText) parsedText += '\n\n'
      section.start = parsedText.length
      parsedText += section.text
    }
  }
  const chunks = config.strategy === 'semantic'
    ? semanticUnits(sections, config.size, kind === 'txt')
    : await splitSections(sections, config)
  if (!chunks.length) throw new Error('没有可索引文字，扫描件需先做 OCR')
  return workerData.includeText ? { chunks, parsedText } : chunks
}
try {
  let value
  if (workerData.sample !== undefined) {
    const sample = { pageContent: workerData.sample }
    cleanPages([sample], 'txt', workerData.cleaning, 'pageContent', 16000)
    value = { text: sample.pageContent.trim() }
  } else if (workerData.preview) {
    value = await (await import('../preview/markup.js')).renderMarkup(workerData.name, workerData.bytes)
  } else value = await extract(workerData.name, workerData.bytes)
  parentPort.postMessage({ value })
} catch (e) {
  const known = [
    '没有可索引文字，扫描件需先做 OCR',
    '切片过多，请拆分后上传',
    '语义分块句子过多，请拆分后上传',
    'Token 长度不足以容纳一个字符',
    '文档文字过多，请拆分后上传',
    '文档页数过多，请拆分后上传',
  ]
  parentPort.postMessage({
    stage,
    error: known.includes(e.message) || (stage === '文本清洗' && e instanceof RagError) ? e.message :
      stage === '文本清洗' ? '请检查清洗规则' : stage === '文本分块' ? '未能生成可索引片段' :
      '无法读取 .' + extension(workerData.name) + ' 文件，请检查文件完整性、加密状态或文本编码',
  })
}
