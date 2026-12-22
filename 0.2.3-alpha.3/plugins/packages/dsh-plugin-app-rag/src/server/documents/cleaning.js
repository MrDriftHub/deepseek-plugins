import { z } from 'zod'
import { cleanReferences } from './references.js'
import { RagError, requireValue } from '../contracts/validation.js'

export const defaultCleaning = {
  spaces: true, blankLines: true, invalidCharacters: true, links: false, paths: false, rules: [],
}
const ruleSchema = z.strictObject({
  pattern: z.string().min(1).max(256).regex(/^[^\0\r\n]+$/).refine(value => value.isWellFormed()),
  flags: z.string().max(5).regex(/^[gimsu]*$/),
  replacement: z.string().max(128).regex(/^[^\0]*$/).refine(value => value.isWellFormed()),
})
export const cleaningSchema = z.strictObject({
  spaces: z.boolean(), blankLines: z.boolean(), invalidCharacters: z.boolean(),
  links: z.boolean(), paths: z.boolean(), rules: z.array(ruleSchema).max(12),
})

function expression({ pattern, flags }) {
  // Always match complete code points. Never interpret replacement text as code.
  return new RegExp(pattern, flags.includes('u') ? flags : flags + 'u')
}

export function cleaningDraft(input) {
  const result = cleaningSchema.safeParse(input)
  if (!result.success) {
    const index = result.error.issues[0].path[1]
    throw new RagError(400, typeof index === 'number' ? '请检查第 ' + (index + 1) + ' 条正则规则' : '请检查清洗设置，最多添加 12 条正则规则')
  }
  for (const [i, rule] of result.data.rules.entries()) {
    try { expression(rule) }
    catch { throw new RagError(400, '第 ' + (i + 1) + ' 条正则表达式或标志无效') }
  }
  return result.data
}

const tooLong = '清洗结果过长，请检查正则替换规则'
// Bound output as it is produced. In particular, a backreference can be far
// larger than the replacement template. Do not materialize all matches at once.
function replaceRule(text, { regex, replacement }, limit) {
  let result = '', cursor = 0
  regex.lastIndex = 0
  for (;;) {
    const match = regex.exec(text)
    if (!match) break
    result += text.slice(cursor, match.index)
    let available = limit - result.length
    const capture = (value = '') => {
      available -= value.length
      requireValue(available >= 0, 422, tooLong)
      return value
    }
    const value = replacement.replace(/\$(\$|&|\d{1,2}|<[^>]+>)/g, (token, key) => {
      if (key === '$') return '$'
      if (key === '&') return capture(match[0])
      if (key[0] === '<') return match.groups ? capture(match.groups[key.slice(1, -1)]) : token
      if (Number(key) && Number(key) < match.length) return capture(match[Number(key)])
      if (key.length === 2 && key[0] !== '0' && Number(key[0]) < match.length)
        return capture(match[Number(key[0])]) + key[1]
      return token
    })
    requireValue(result.length + value.length <= limit, 422, tooLong)
    result += value
    cursor = match.index + match[0].length
    if (!regex.global) break
    if (!match[0].length) regex.lastIndex += text.codePointAt(cursor) > 0xffff ? 2 : 1
  }
  if (!cursor && !result) return text
  requireValue(result.length + text.length - cursor <= limit, 422, tooLong)
  return result + text.slice(cursor)
}

function standard(text, config, markdown) {
  // Word field separators (13–15 hex) carry the visible result. Drop the
  // other controls first, including zero-width characters inside addresses.
  if (config.invalidCharacters)
    text = text.replace(/[\u0001-\u0008\u000b\u000e-\u0012\u0016-\u001f\u007f-\u009f\ufffd\ufffe\uffff\u200b\ufeff]/gu, '')
  text = cleanReferences(text, config)
  if (config.invalidCharacters) text = text.replace(/[\x13-\x15]/g, '')
  if (config.spaces) {
    // Preserve leading indentation, tabs, and Markdown hard line breaks.
    text = text.replace(/[ \u00a0\u3000]+/g, (spaces, i, source) => {
      const edge = i + spaces.length
      if (!i || source[i - 1] === '\n' || source[i - 1] === '\t') return spaces
      if (edge === source.length || source[edge] === '\n') return markdown && spaces.endsWith('  ') ? '  ' : ''
      return ' '
    })
  }
  if (config.blankLines) text = text.replace(/\n(?:[^\S\r\n\f]*\n){2,}/g, '\n\n')
  return text
}

function cleanMarkdown(text, config) {
  // Preserve literal spacing in fenced blocks, but still honor explicit address removal.
  const parts = []
  let fence, start = 0
  for (const line of text.matchAll(/^ {0,3}(\x60{3,}|~{3,})(.*)$/gm)) {
    if (!fence) {
      parts.push(standard(text.slice(start, line.index), config, true))
      start = line.index
      fence = line[1]
    } else if (line[1].startsWith(fence) && !line[2].trim()) {
      const end = line.index + line[0].length
      parts.push(cleanReferences(text.slice(start, end), config))
      start = end
      fence = undefined
    }
  }
  parts.push(fence ? cleanReferences(text.slice(start), config) : standard(text.slice(start), config, true))
  return parts.join('')
}

export function createCleaner(config, kind, limit = 2_000_000) {
  const rules = config.rules.map(rule => ({
    regex: expression(rule),
    replacement: rule.replacement.replace(/\\([nt\\])/g, (_, c) => ({ n: '\n', t: '\t', '\\': '\\' })[c]),
  }))
  return raw => {
    let text = raw.replace(/\r\n?/g, '\n').replaceAll('\0', '')
    text = kind === 'md' ? cleanMarkdown(text, config) : standard(text, config, false)
    for (const rule of rules) text = replaceRule(text, rule, limit)
    text = text.replace(/\r\n?/g, '\n')
    requireValue(text.length <= limit, 422, tooLong)
    return text
  }
}
