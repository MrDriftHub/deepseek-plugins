import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { Storage } from '../server/storage.ts'
import { HistoryError, type authorize } from './access.ts'

type Access = ReturnType<typeof authorize>
type Query = { query: string; limit: number; after?: number; before?: number }
export type Source = { seq: number; messageId: string }

const normal = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}]/gu, '')
function terms(text: string) {
  const words = new Set<string>()
  for (const part of text
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{Script=Han}]+|[a-z0-9_-]{2,}/gu) ?? []) {
    if (/^[a-z0-9_-]/.test(part)) words.add(part)
    else for (let i = 1; i < part.length; i++) words.add(part.slice(i - 1, i + 1))
  }
  return words
}
function similarity(a: Set<string>, b: Set<string>) {
  let overlap = 0
  for (const key of a) if (b.has(key)) overlap++
  return overlap / Math.max(1, Math.sqrt(a.size * b.size))
}
const sensitive =
  /(?:password|passwd|secret|api[-_ ]?key|access[-_ ]?token|token|密码|口令|密钥|令牌|私钥)["']?\s*(?:是|为|等于|[:=：]|\s)\s*\S+|\b(?:sk-|gh[pousr]_|AKIA|eyJ|xox[baprs]-)[\w.-]{8,}|\b(?:Bearer|Basic)\s+\S+|-----BEGIN .*PRIVATE KEY|:\/\/[^\s/]+:[^\s/]+@/i
const pause =
  /^(?:请|麻烦)?(?:帮我)?(暂停|停止|关闭|恢复|开启|继续|重新开启)(?:记忆)?(?:自动)?学习[。！!.\s]*$/
const exclude = /^(?:请|麻烦)?(?:你)?(?:帮我)?(?:不要记|别记|不保存|不要学习|忘掉|忘了|忘记|以后别再学)/

function message(e: SessionEvent) {
  const m = e.type === 'user/message' && e.data.source.kind === 'user'
    ? e.data
    : e.type === 'assistant/message' && e.data.message.source.kind === 'model'
      ? e.data.message : undefined
  if (!m?.id) return
  const blocks = m.content.flatMap(b => b.type === 'text' ? [b.text] : [])
  const text = blocks.join('\n')
  if (!text.trim() || blocks.some(b => sensitive.test(b)) || sensitive.test(blocks.join('')) || sensitive.test(text)) return
  if (m.role === 'user' && (pause.test(text.trim()) || exclude.test(text.trim()))) return
  return { role: m.role, text, time: e.time, source: { seq: e.seq, messageId: m.id } }
}

type Match = NonNullable<ReturnType<typeof message>> & { score: number }

export async function search(storage: Storage, access: Access, query: Query) {
  const { owner, session, check } = access
  const needle = normal(query.query)
  if (!needle) throw new HistoryError('请输入有效关键词')
  const words = terms(query.query)
  const hits: Match[] = []
  const limit = 128
  let before: number | undefined
  while (true) {
    check()
    const page: SessionEvent[] = await storage.request({
      op: 'sourcePage', owner, session, limit, before, since: query.after ?? 0,
    })
    check()
    for (const event of page) {
      if (query.before !== undefined && event.time > query.before) continue
      const item = message(event)
      if (!item) continue
      const score = normal(item.text).includes(needle) ? 1 : similarity(words, terms(item.text))
      if (!score) continue
      hits.push({ ...item, score })
      hits.sort((a, b) => b.score - a.score || b.time - a.time || b.source.seq - a.source.seq)
      if (hits.length > query.limit) hits.pop()
    }
    if (page.length < limit) return hits
    const last = page[page.length - 1].seq
    if (before !== undefined && last >= before) throw new Error('历史消息游标无效')
    before = last
  }
}

export async function read(storage: Storage, access: Access, source: Source, adjacent: number) {
  const { owner, session, check } = access
  const seqs = Array.from({ length: adjacent * 2 + 1 }, (_, i) => source.seq - adjacent + i).filter(n => n >= 0)
  const batch = await storage.request<{ session: string; events: SessionEvent[] }[]>({
    op: 'readSourceBatch', owner, sources: [{ session, seqs }],
  })
  check()
  const events = batch.find(row => row.session === session)?.events
  const messages = events?.flatMap(e => {
    if (!seqs.includes(e.seq)) return []
    const item = message(e)
    if (!item) return []
    const { role, text, time } = item
    const matched = e.seq === source.seq && item.source.messageId === source.messageId
    return [{ matched, role, time, text }]
  })
  if (!messages?.some(m => m.matched)) throw new HistoryError('原消息不可用，请重新搜索')
  return { messages, partial: messages.length !== seqs.length }
}
