import { characters } from '../transport/events.js'
import { requireValue } from '../contracts/state.js'

const breaks = text => text.match(/[\n\f]/g)?.length ?? 0

export function readingRange({ startLine = 1, endLine, offset = 0 }, limit) {
  for (const line of [startLine, endLine]) {
    requireValue(line === undefined || (Number.isSafeInteger(line) && line > 0 && line <= 2147483647),
      400, '行号必须是从 1 开始的整数')
  }
  requireValue(endLine === undefined || startLine <= endLine, 400, '起始行不能大于终止行')
  requireValue(Number.isSafeInteger(offset) && offset >= 0 && offset <= 2_100_000, 400, '起始位置无效')
  return { startLine, endLine, offset, limit }
}

// Line numbers are one-based and inclusive. Offsets count Unicode code points
// within the requested range. Preserve LF and PDF page breaks in the response.
export function textWindow(body, { startLine, endLine, offset, limit }) {
  if (body == null) return
  const totalCharacters = characters(body)
  let line = 1, start = startLine === 1 ? 0 : body.length, end = body.length
  for (const match of body.matchAll(/[\n\f]/g)) {
    if (line === endLine) end = match.index
    if (++line === startLine) start = match.index + 1
  }
  const range = body.slice(start, end)
  let length = 0, skipped = 0, text = '', previous = '', following = ''
  for (const char of range) {
    if (length < offset) {
      if (char === '\n' || char === '\f') skipped++
      previous = char
    } else if (length < offset + limit) text += char
    else if (length === offset + limit) following = char
    length++
  }
  return { text, length, skipped, previous, following, totalCharacters, totalLines: body ? line : 0 }
}

export function describeWindow({ text, length, skipped, previous, following, totalCharacters, totalLines }, range) {
  const { startLine, endLine, offset, limit } = range
  const charactersRead = characters(text)
  const remainingCharacters = Math.max(0, length - offset - charactersRead)
  const last = Math.min(endLine ?? totalLines, totalLines)
  // A separator immediately after a completed line belongs to the previous
  // window for counting purposes. Preserve it in text for lossless resumption.
  const leadingSeparator = /[^\n\f]/.test(previous) && /^[\n\f]/.test(text)
  const first = startLine + skipped + Number(leadingSeparator)
  const endsInText = /[^\n\f]$/.test(text)
  const partial = remainingCharacters > 0 && endsInText && !/[\n\f]/.test(following)
  const linesRead = remainingCharacters
    ? breaks(text) + Number(endsInText) - Number(leadingSeparator)
    : charactersRead || (!length && !offset) ? Math.max(0, last - first + 1) : 0
  const remainingLines = remainingCharacters ? last - first + 1 - linesRead + Number(partial) : 0
  const notices = []
  if (startLine > totalLines || (endLine !== undefined && endLine > totalLines))
    notices.push(`正文共 ${totalLines} 行，超出范围的行已忽略。`)
  if (remainingCharacters) {
    notices.push(`本次达到 ${limit} 字符上限，读到 ${linesRead} 行，所选范围还有 ${remainingLines} 行${partial ? '（含当前行的剩余部分）' : ''}。保持原参数，使用 nextOffset 续读。`)
  }
  return {
    text, totalLines, totalCharacters, charactersRead, remainingCharacters, linesRead, remainingLines,
    ...(linesRead ? { startLine: first, endLine: first + linesRead - 1 } : {}),
    ...(remainingCharacters ? { nextOffset: offset + charactersRead } : {}),
    ...(notices.length ? { notice: notices.join('') } : {}),
  }
}
