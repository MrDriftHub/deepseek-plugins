import { parentPort, workerData } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { splitSections, semanticUnits } from './chunking.js'
import { extension } from './state.js'

const config = workerData.chunking
const sections = []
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
async function extract(name, bytes) {
  const kind = extension(name)
  if (kind === 'pdf') {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const assets = import.meta.resolve('pdfjs-dist/package.json')
    const task = getDocument({
      data: new Uint8Array(bytes),
      useSystemFonts: false,
      isEvalSupported: false,
      disableFontFace: true,
      useWorkerFetch: false,
      standardFontDataUrl: fileURLToPath(new URL('standard_fonts/', assets)),
      cMapUrl: fileURLToPath(new URL('cmaps/', assets)),
      cMapPacked: true,
    })
    try {
      const pdf = await task.promise
      if (pdf.numPages > 1200) throw new Error('文档页数过多，请拆分后上传')
      for (let page = 1; page <= pdf.numPages; page++) {
        const sheet = await pdf.getPage(page)
        const { items } = await sheet.getTextContent()
        add(
          items
            .filter((item) => 'str' in item)
            .map((item) => item.str + (item.hasEOL ? '\n' : ''))
            .join('')
            // Some embedded CJK fonts map ordinary characters to compatibility radicals.
            .replace(/[\u2e80-\u2fdf\uf900-\ufaff\u{2f800}-\u{2fa1f}]/gu, (c) => c.normalize('NFKC')),
          '第 ' + page + ' 页',
          page,
        )
        sheet.cleanup()
      }
    } finally {
      await task.destroy()
    }
  } else if (kind === 'docx') {
    const [{ default: mammoth }, { parseFragment }] = await Promise.all([import('mammoth'), import('parse5')])
    const doc = await mammoth.convertToHtml(
      { buffer: Buffer.from(bytes) },
      {
        externalFileAccess: false,
        convertImage: mammoth.images.imgElement(async () => ({ src: '' })),
      },
    )
    const writer = sectionWriter()
    for (const node of parseFragment(doc.value).childNodes) {
      if (/^h[1-6]$/.test(node.tagName)) writer.heading(nodeText(node), Number(node.tagName.slice(1)))
      else if (node.tagName) writer.block(nodeText(node))
    }
    writer.flush()
  } else {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n')
    if (kind === 'md') {
      const { fromMarkdown } = await import('mdast-util-from-markdown')
      const writer = sectionWriter()
      for (const node of fromMarkdown(text).children) {
        if (node.type === 'heading') writer.heading(nodeText(node), node.depth)
        else writer.block(text.slice(node.position.start.offset, node.position.end.offset))
      }
      writer.flush()
    } else {
      const paragraphs = text.split(/\n\s*\n/)
      paragraphs.forEach((paragraph, i) => add(paragraph, '第 ' + (i + 1) + ' 段'))
    }
  }
  const chunks =
    config.strategy === 'semantic'
      ? semanticUnits(sections, config.size, kind === 'txt')
      : await splitSections(sections, config)
  if (!chunks.length) throw new Error('没有可索引文字，扫描件需先做 OCR')
  return chunks
}
try {
  const value = workerData.preview
    ? await (await import('./reader-markup.js')).renderMarkup(workerData.name, workerData.bytes)
    : await extract(workerData.name, workerData.bytes)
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
    error: known.includes(e.message) ? e.message : '无法读取文档，请检查文件格式、密码或 UTF-8 编码',
  })
}
