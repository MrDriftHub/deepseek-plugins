// Match the server's grading normalization, but keep the original text for
// display. Only the rank marked by the server is eligible for highlighting.
const fold = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')

export function locate(text: string, expected: string) {
  const wanted = fold(expected)
  if (!wanted) return
  const start = fold(text).indexOf(wanted)
  if (start < 0) return
  let offset = 0, length = 0, from = -1
  for (const char of text) {
    length += fold(char).length
    if (from < 0 && length > start) from = offset
    offset += char.length
    if (length >= start + wanted.length) {
      // A combining sequence may normalize differently in isolation.
      if (fold(text.slice(from, offset)) === wanted) return { from, to: offset }
      return
    }
  }
}

// A generated reference may contain an entire multi-paragraph chunk.
// Choose an actual sentence near the question, never a generated summary.
export function preview(text: string, query: string) {
  const compact = (s: string) => s.trim().replace(/\s+/gu, ' ')
  const whole = compact(text)
  if (whole.length <= 120) return whole
  const question = fold(query)
  const size = Math.min(3, question.length)
  let best = '', score = 0
  for (const match of text.matchAll(/[^。！？!?；\r\n]+[。！？!?；]?/gu)) {
    // Overlap windows for unpunctuated text so a match at the end of a
    // long paragraph can still be shown inside the preview.
    const sentence = Array.from(compact(match[0]))
    for (let start = 0; start < sentence.length; start += 60) {
      const excerpt = sentence.slice(start, start + 120).join('')
      const key = fold(excerpt)
      const seen = new Set<string>()
      for (let i = 0; size && i + size <= key.length; i++) {
        const part = key.slice(i, i + size)
        if (question.includes(part)) seen.add(part)
      }
      if (seen.size > score) { score = seen.size; best = excerpt }
      if (start + 120 >= sentence.length) break
    }
  }
  return best || Array.from(whole).slice(0, 120).join('')
}

// Some chunks include a standalone heading, others carry no section metadata.
export function heading(text: string) {
  const lines = text.match(/^第[零〇一二三四五六七八九十百千万两\d]+[章节编][^\S\r\n]+[^\r\n。；，！？]{1,32}$/gmu)
  return lines?.length === 1 ? lines[0].trim() : ''
}
