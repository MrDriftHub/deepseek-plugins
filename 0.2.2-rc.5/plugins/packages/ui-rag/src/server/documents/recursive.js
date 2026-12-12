// Offsets for reader locators are UTF-16 offsets in the same string passed to the splitter.
export async function recursiveBody(documents, kind) {
  const anchors = []
  let text = ''
  if (kind === 'pdf' || kind === 'csv') {
    let previousPage = 1
    for (const [index, doc] of documents.entries()) {
      const page = doc.metadata?.loc?.pageNumber
      let part = doc.pageContent
      if (kind === 'pdf') {
        text += '\f'.repeat(page - previousPage)
        previousPage = page
        part = part.replaceAll('\f', '\n').replace(/[\u2e80-\u2fdf\uf900-\ufaff\u{2f800}-\u{2fa1f}]/gu, c => c.normalize('NFKC'))
      } else if (index) text += '\n\n'
      part = clean(part).trim()
      if (part) anchors.push({ offset: text.length, locator: page ? '第 ' + page + ' 页' : '第 ' + (index + 1) + ' 条记录', page })
      text += part
    }
  } else {
    text = clean(documents[0]?.pageContent || '').trim()
    anchors.push({ offset: 0, locator: '第 1 段' })
    if (kind === 'md') {
      const { fromMarkdown } = await import('mdast-util-from-markdown')
      for (const node of fromMarkdown(text).children) {
        if (node.type === 'heading') anchors.push({ offset: node.position.start.offset, locator: text.slice(node.position.start.offset, node.position.end.offset).split('\n')[0].replace(/^#{1,6}\s+/, '').trim().slice(0, 240) })
      }
    } else {
      for (const match of text.matchAll(/\n[^\S\n]*\n\s*/g)) {
        anchors.push({ offset: match.index + match[0].length, locator: '第 ' + (anchors.length + 1) + ' 段' })
      }
    }
  }
  return { text, anchors }
}

function clean(text) {
  return text.replace(/\r\n?/g, '\n').replaceAll('\0', '')
}

function locate(anchors, offset) {
  let low = 0, high = anchors.length
  while (low + 1 < high) {
    const middle = Math.floor((low + high) / 2)
    if (anchors[middle].offset <= offset) low = middle
    else high = middle
  }
  return anchors[low]
}

export function splitRecursiveBody(body, config, positions = false) {
  const parts = splitWindows(body, config, 0, positions || config.strategy === 'parent-child')
  if (config.strategy !== 'parent-child') return parts
  const children = []
  for (const [index, parent] of parts.entries()) {
    const group = splitWindows({ ...body, text: parent.text }, { size: config.childSize, overlap: config.childOverlap }, parent.start, true)
    for (const child of group) children.push({ ...child, role: 'child', parentOrdinal: index })
    if (children.length > 4000) throw new Error('切片过多，请拆分后上传')
    parent.role = 'parent'
  }
  // Keep indexed child ordinals contiguous for vector stores and retries.
  for (const child of children) child.parentOrdinal += children.length
  return children.concat(parts)
}

function splitWindows({ text, anchors }, { size, overlap = 0, strategy }, base = 0, positions = strategy === 'parent-child') {
  if (!text.trim()) throw new Error('没有可索引文字，扫描件需先做 OCR')
  if (text.length > 2_000_000) throw new Error('文档文字过多，请拆分后上传')
  // Map character positions to JS offsets without splitting a surrogate pair.
  const offsets = new Uint32Array(text.length + 1)
  let length = 0, offset = 0
  for (const char of text) {
    offset += char.length
    offsets[++length] = offset
  }
  const chunks = []
  for (let start = 0; start < length;) {
    let end = Math.min(start + size, length)
    if (end < length) {
      // Fall back from paragraph to sentence, word and finally character boundaries.
      // Search near the end so an early heading cannot create a tiny chunk.
      const floor = start + overlap + Math.ceil((size - overlap) / 2)
      const tail = text.slice(offsets[floor], offsets[end])
      for (const boundary of ['\n\n', '\f', '\n', '。', '！', '？', '；', '，', ' ']) {
        const pos = tail.lastIndexOf(boundary)
        if (pos < 0) continue
        end -= Array.from(tail.slice(pos + boundary.length)).length
        break
      }
    }
    const body = text.slice(offsets[start], offsets[end])
    if (body.trim()) {
      const first = locate(anchors, base + offsets[start] + body.length - body.trimStart().length)
      const last = locate(anchors, base + offsets[start] + body.trimEnd().length - 1)
      const locator = first.locator === last.locator ? first.locator : first.locator + ' – ' + last.locator
      chunks.push({ text: body, locator, ...(positions ? { start: base + offsets[start], end: base + offsets[end] } : {}), ...(first.page ? { page: first.page } : {}) })
      if (chunks.length > 4000) throw new Error('切片过多，请拆分后上传')
    }
    if (end === length) break
    start = end - overlap
  }
  return chunks
}
