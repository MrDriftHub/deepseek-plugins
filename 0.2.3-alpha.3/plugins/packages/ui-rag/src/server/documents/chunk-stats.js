// Count Unicode code points without allocating an array of a whole document.
export function characters(text) {
  let count = 0
  for (const _ of text) count++
  return count
}

// Older chunks may have no offsets. Match in both directions in ordinal order
// so that a repeated passage only gets a line number if its position is clear.
// Overlap is allowed. Parents and their children are two independent sequences.
function positions(chunks, body, sameLayout) {
  const starts = chunks.map(({ start, end, text }) =>
    sameLayout && Number.isInteger(start) && start >= 0 && end === start + text.length &&
      body.startsWith(text, start) ? start : undefined)
  if (!starts.includes(undefined)) return starts
  const latest = starts.slice()
  let cursor = body.length
  for (let i = chunks.length - 1; i >= 0; i--) {
    if (chunks[i].role !== 'parent' && chunks[i + 1]?.role === 'parent') cursor = body.length
    latest[i] ??= cursor < 0 ? -1 : body.lastIndexOf(chunks[i].text, cursor)
    if (latest[i] >= 0) cursor = latest[i] - 1
  }
  cursor = 0
  for (const [i, chunk] of chunks.entries()) {
    if (chunk.role === 'parent' && chunks[i - 1]?.role !== 'parent') cursor = 0
    const start = starts[i] ?? body.indexOf(chunk.text, cursor)
    starts[i] = start === latest[i] ? start : -1
    if (start >= 0) cursor = start + 1
  }
  return starts
}

// Splitter offsets use UTF-16. Count line breaks once per document, never
// re-scan the preceding text for each hit. A PDF page break starts a new line.
export function annotateChunks(chunks, body, sameLayout = true) {
  const lines = new Uint32Array(body.length + 1)
  lines[0] = 1
  for (let i = 0; i < body.length; i++) {
    lines[i + 1] = lines[i] + Number(body[i] === '\n' || body[i] === '\f')
  }
  const totalCharacters = characters(body)
  const totalLines = body ? lines[body.length] : 0
  const totalChunks = chunks.filter(c => c.role !== 'parent').length
  const starts = positions(chunks, body, sameLayout)
  for (const [index, chunk] of chunks.entries()) {
    const { text } = chunk
    const start = starts[index], end = start + text.length
    chunk.stats = {
      totalCharacters, totalChunks, totalLines, chunkCharacters: characters(text),
      ...(start >= 0 && end > start ? { startLine: lines[start], endLine: lines[end - 1] } : {}),
    }
  }
  return chunks
}

export function passageInfo(chunk, key, parent) {
  if (!chunk.stats) return {}
  const { totalCharacters, totalChunks, chunkCharacters } = chunk.stats
  return {
    ...chunk.stats, chunkIndex: Number(key.split('/')[1]) + 1,
    otherChunks: Math.max(0, totalChunks - 1),
    otherCharacters: Math.max(0, totalCharacters - chunkCharacters),
    ...(parent?.stats?.startLine ? { contextStartLine: parent.stats.startLine, contextEndLine: parent.stats.endLine } : {}),
  }
}
