export const kinds = ['个人', '项目', '情景', '经验'] as const
export type Kind = (typeof kinds)[number]
export type Entry = {
  text: string
  kind: Kind
  scope: string
  pinned: boolean
  locked: boolean
  enabled: boolean
  importance: number
}
export type Source = { session: string; seq: number; end: number }
export type Item = Entry & {
  id: string
  revision: number
  created: number
  updated: number
  used: number
  confidence: number
  derived: boolean
  sources: Source[]
}
export type Candidate = Entry & {
  id: string
  source?: Source
  reason: string
  created: number
  target?: string
  revision?: number
  duplicate?: string
  duplicateRevision?: number
}
export type Version = { id: string; revision: number; time: number; action: string; text: string }
export type Hit = { id: string; revision: number; reason: string }
export type Recall = { session: string; turn: number; time: number; hits: Hit[] }
export const defaults = {
  use: true,
  collect: false,
  feedback: true,
  ordinary: true,
  workspace: true,
}
export const policy = {
  extract: true,
  run: '每轮结束后',
  model: '',
  redact: true,
  recall: '固定项与关键词',
  lookup: true,
  history: 30,
  top: 6,
  tokens: 2048,
  percent: 5,
  schedule: '每周',
  merge: true,
  expire: 90,
  grace: 30,
  extraction: '',
  conflict: '',
  organize: '',
}
export const prompts = {
  extraction:
    '提取用户明确表达的长期偏好、已确定的项目决策、具体事件或可复用经验。略去一次性问题、引用和临时任务。事实需有用户原文支持，不推断身份。不要保存口令、密钥和令牌。没有合适内容时返回空数组。',
  conflict:
    '已有记忆与新事实描述同一偏好或约定时，指出需要更新的条目编号。相同内容跳过。发生矛盾保留新事实，交由本人确认，不擅自改写既有约定。',
  organize:
    '只合并同一范围、含义一致的重复记忆，保留适用条件和明确约束。不同日期的独立事件、不同结论或相互矛盾的内容不可合并。',
}
export type Preferences = typeof defaults
export type Policy = typeof policy
export type Workspace = { id: string; name: string }
export type Snapshot = {
  admin: boolean
  connected: boolean
  configured: boolean
  address?: string
  schema?: string
  namespace?: string
  tls?: string
  workspaces: Workspace[]
  sessions: { id: string; scope: string; name: string }[]
  preferences: Preferences
  policy?: Policy
  revision: number
  prefRevision: number
  items: Item[]
  candidates: Candidate[]
  versions: Version[]
  recalls: Recall[]
}
export type Checkpoint = { text: string; source: Source; time: number }
export const day = 86_400_000
export const normal = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}]/gu, '')
export function terms(text: string) {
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
export function similarity(a: Set<string>, b: Set<string>) {
  let overlap = 0
  for (const key of a) if (b.has(key)) overlap++
  return overlap / Math.max(1, Math.sqrt(a.size * b.size))
}
export const sensitive =
  /(?:password|passwd|secret|api[-_ ]?key|access[-_ ]?token|token|密码|口令|密钥|令牌|私钥)\s*(?:是|为|等于|[:=：]|\s)\s*\S+|\b(?:sk-|gh[pousr]_|AKIA|eyJ|xox[baprs]-)[\w.-]{8,}|\bBearer\s+\S+|-----BEGIN .*PRIVATE KEY|:\/\/[^\s/]+:[^\s/]+@/i
export function rank(items: Item[], query: string, scope: string, p: Policy, window: number, tool = false) {
  if (tool ? !p.lookup : p.recall === '关闭') return []
  const keys = terms(query.slice(-4000))
  const ranked = items
    .filter((x) => x.enabled && (x.scope === 'account' || x.scope === scope))
    .map((x) => {
      const match = similarity(terms(x.text), keys)
      const fixed = x.pinned && !tool
      const stale = Date.now() - Math.max(x.used, x.updated) > p.expire * day
      return {
        item: x,
        reason: tool ? '工具检索' : fixed ? '固定召回' : '关键词相关',
        score:
          (fixed ? 10 : 0) + match * 5 + x.importance / 10 + x.confidence / 200 - (stale && !x.locked ? 0.5 : 0),
        include: fixed || ((tool || p.recall !== '仅固定项') && match > 0),
      }
    })
    .filter((x) => x.include)
    .sort((a, b) => b.score - a.score || b.item.updated - a.item.updated)
  // Conservative UTF-8 budget covers literal JSON and the accompanying warning.
  let left = Math.min(p.tokens, Math.floor((window * p.percent) / 100)) - 180
  return ranked
    .filter(({ item }) => {
      const size = new TextEncoder().encode(JSON.stringify(item.text)).length + 4
      if (size > left) return false
      left -= size
      return true
    })
    .slice(0, p.top)
}
