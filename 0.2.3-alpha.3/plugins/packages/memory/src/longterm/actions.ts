import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { conflict, requireThat, type Transaction } from './database.ts'
import { defaults, kinds, normal, rank, sensitive, type Item, type Snapshot, type Entry } from './types.ts'
import type { MemoryRuntime } from './runtime.ts'

const number = (max: number, min = 0) => z.int().min(min).max(max)
const string = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .refine((s) => !s.includes('\0'))
const flag = z.boolean(),
  rev = number(Number.MAX_SAFE_INTEGER)
const source = z
  .strictObject({ session: string, seq: rev, end: rev })
  .refine((x) => x.seq <= x.end && x.end - x.seq <= 4096)
const entry = z.strictObject({
  text: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .refine((s) => !sensitive.test(s) && !s.includes('\0')),
  kind: z.enum(kinds),
  scope: string,
  pinned: flag,
  locked: flag,
  enabled: flag,
  importance: number(5, 1),
})
const prefs = z.strictObject({ use: flag, collect: flag, feedback: flag, workspace: flag, ordinary: flag })
const prompt = z
  .string()
  .max(16000)
  .refine((s) => !s.includes('\0'))
const settings = z.strictObject({
  extract: flag,
  run: z.enum(['每轮结束后', '压缩前', '会话空闲后']),
  model: z.string().max(1024),
  redact: flag,
  recall: z.enum(['固定项与关键词', '仅固定项', '关闭']),
  lookup: flag,
  history: number(3650, 1),
  top: number(50, 1),
  tokens: number(64000, 256),
  percent: number(30, 1),
  schedule: z.enum(['每周', '每月', '仅手动']),
  merge: flag,
  expire: number(3650, 1),
  grace: number(3650, 1),
  extraction: prompt,
  conflict: prompt,
  organize: prompt,
})
export const command = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('view') }),
  z.strictObject({ op: z.literal('test') }),
  z.strictObject({ op: z.literal('policy'), revision: rev, value: settings }),
  z.strictObject({ op: z.literal('preferences'), revision: rev, value: prefs }),
  z.strictObject({ op: z.literal('add'), value: entry, source: source.optional() }),
  z.strictObject({ op: z.literal('change'), id: z.uuid(), revision: rev, value: entry }),
  z.strictObject({ op: z.literal('delete'), id: z.uuid(), revision: rev }),
  z.strictObject({ op: z.literal('ignore'), id: z.uuid() }),
  z.strictObject({ op: z.literal('approve'), id: z.uuid(), value: entry }),
  z.strictObject({ op: z.literal('checkpoints'), session: string }),
  z.strictObject({ op: z.literal('source'), source }),
  z.strictObject({ op: z.literal('preview'), query: z.string().trim().min(1).max(4000), scope: string }),
  z.strictObject({ op: z.literal('conversation'), session: string, temporary: flag.optional() }),
  z.strictObject({ op: z.literal('organize') }),
])
type Action = z.infer<typeof command>
export async function act(
  runtime: MemoryRuntime,
  owner: string,
  admin: boolean,
  a: Action,
  guard: () => void,
  signal: AbortSignal,
) {
  const { db, dir } = runtime
  guard()
  if (a.op === 'test' || a.op === 'policy') requireThat(admin)
  if (a.op === 'test') {
    await db.open(true)
    await db.run(owner, guard, (tx) => tx.config())
    return { ok: true }
  }
  if (a.op === 'checkpoints' || a.op === 'source') {
    const src = a.op === 'source' ? a.source : undefined
    return dir.read(owner, a.op === 'checkpoints' ? a.session : a.source.session, guard, src, signal)
  }
  if (a.op === 'organize') {
    await runtime.maintain(owner, guard, true)
    runtime.invalidate(owner)
    return { ok: true }
  }
  if (a.op === 'view') {
    await db.open()
    const view: Snapshot = {
      ...db.view(admin),
      admin,
      workspaces: dir.workspaces(owner),
      sessions: dir.list(owner),
      items: [],
      recalls: [],
      candidates: [],
      versions: [],
      preferences: defaults,
      revision: 0,
      prefRevision: 0,
    }
    if (!view.connected || !owner) return view
    try {
      return await db.run(owner, guard, async (tx) => {
        const pref = await tx.prefs(),
          config = await tx.config()
        const items = (await tx.list())
          .filter((x) => dir.valid(owner, x.scope))
          .map((x) => (dir.visible(owner, x) ? x : { ...x, enabled: false }))
        const ids = new Set(items.map((x) => x.id))
        const newest = <T extends { time: number }>(rows: T[]) => rows.sort((a, b) => b.time - a.time)
        const candidates = (await tx.all('candidates')).filter(
          (x) =>
            dir.valid(owner, x.scope) &&
            (!x.source || dir.scope(owner, x.source.session)) &&
            (!x.target || ids.has(x.target)),
        )
        const recalls = newest(await tx.all('recalls'))
          .filter((x) => dir.scope(owner, x.session))
          .slice(0, 500)
        const versions = newest(await tx.all('versions')).filter((x) => ids.has(x.id))
        return {
          ...view,
          preferences: pref.value,
          prefRevision: pref.revision,
          ...(admin && { policy: config.value, revision: config.revision }),
          items: items.sort((a, b) => b.updated - a.updated),
          versions,
          recalls,
          candidates: candidates.sort((a, b) => b.created - a.created),
        }
      })
    } catch {
      guard()
      return { ...view, connected: false }
    }
  }
  if (a.op === 'add' && a.source) {
    const events = await dir.read(owner, a.source.session, guard, a.source, signal)
    requireThat(events.some((x) => x.source.seq === a.source?.seq))
  }
  if (a.op === 'policy' && a.value.model) await runtime.validateRoute(a.value.model, signal)
  const check = () => {
    guard()
    if ('session' in a) requireThat(dir.scope(owner, a.session))
    if ('value' in a && 'scope' in a.value) requireThat(dir.valid(owner, a.value.scope))
    if (a.op === 'add' && a.source) requireThat(dir.scope(owner, a.source.session))
  }
  const result = await db.run(
    owner,
    check,
    async (tx) => {
      if (a.op === 'preferences') {
        const pref = await tx.prefs()
        conflict(a.revision === pref.revision)
        await tx.set('preferences', 'self', { ...pref, revision: pref.revision + 1, value: a.value })
      } else if (a.op === 'policy') {
        const config = await tx.config()
        conflict(a.revision === config.revision)
        await tx.set('policies', 'site', { revision: a.revision + 1, value: a.value })
      } else if (a.op === 'conversation') {
        const pref = await tx.prefs(),
          temp = new Set(pref.temporary)
        if (a.temporary !== undefined) {
          if (a.temporary) {
            temp.add(a.session)
            await tx.cancelSession(a.session)
          } else temp.delete(a.session)
          await tx.set('preferences', 'self', { ...pref, temporary: [...temp] })
        }
        if (temp.has(a.session)) return { temporary: true, hits: [], pending: 0 }
        const session = a.session
        const recent = await tx.recent(session)
        const hits = recent.filter((x) => x.turn === recent[0]?.turn).flatMap((x) => x.hits)
        const items = hits.length ? (await tx.list()).filter((x) => dir.visible(owner, x) && x.enabled) : []
        return {
          temporary: false,
          hits: hits.map((h) => ({
            ...h,
            text: items.find((x) => x.id === h.id && x.revision === h.revision)?.text,
          })),
          pending: pref.value.feedback
            ? (await tx.all('candidates')).filter((x) => x.source?.session === session).length
            : 0,
        }
      } else if (a.op === 'preview') {
        requireThat(a.scope !== 'account' && dir.valid(owner, a.scope))
        const pref = await tx.prefs()
        if (!pref.value.use || !(a.scope === 'ordinary' ? pref.value.ordinary : pref.value.workspace)) return []
        return rank(
          (await tx.list()).filter((x) => dir.visible(owner, x)),
          a.query,
          a.scope,
          (await tx.config()).value,
          Infinity,
        ).map(({ item, reason }) => ({ id: item.id, reason }))
      } else if (a.op === 'ignore') {
        requireThat(await tx.get('candidates', a.id))
        await tx.remove('candidates', a.id)
      } else {
        await mutate(runtime, tx, a, check)
      }
      return { ok: true }
    },
    a.op === 'policy',
  )
  if (a.op !== 'preview' && (a.op !== 'conversation' || a.temporary !== undefined))
    runtime.invalidate(a.op === 'policy' ? undefined : owner)
  return result
}

async function mutate(
  runtime: MemoryRuntime,
  tx: Transaction,
  a: Extract<Action, { op: 'add' | 'change' | 'delete' | 'approve' }>,
  check: () => void,
) {
  const { dir } = runtime,
    owner = tx.owner,
    items = await tx.list()
  const current = (id: string, revision: number) => {
    const item = items.find((x) => x.id === id)
    requireThat(item && dir.valid(owner, item.scope))
    conflict(item.revision === revision)
    return item
  }
  if (a.op === 'delete') {
    current(a.id, a.revision)
    await tx.erase(a.id)
    return
  }
  const data: Entry = a.value
  requireThat(data.kind !== '项目' || !['account', 'ordinary'].includes(data.scope), 400, '项目记忆需要选择工作区')
  requireThat(
    data.kind !== '个人' || ['account', 'ordinary'].includes(data.scope),
    400,
    '个人记忆请选择本账号或普通对话',
  )
  let old: Item | undefined, duplicate: Item | undefined
  let source = a.op === 'add' ? a.source : undefined
  if (a.op === 'change') {
    old = current(a.id, a.revision)
    requireThat(!data.enabled || dir.visible(owner, old))
  }
  if (a.op === 'approve') {
    const c = await tx.get('candidates', a.id)
    requireThat(c && dir.valid(owner, c.scope))
    source = c.source
    if (c.target) old = current(c.target, c.revision!)
    if (c.duplicate) duplicate = current(c.duplicate, c.duplicateRevision!)
    conflict(!old?.locked && !duplicate?.locked)
    if (source) requireThat(dir.scope(owner, source.session))
    await tx.remove('candidates', a.id)
  }
  requireThat(
    !items.some(
      (x) =>
        x.id !== old?.id &&
        x.id !== duplicate?.id &&
        x.scope === data.scope &&
        normal(x.text) === normal(data.text),
    ),
    409,
    '该范围已有相同记忆',
  )
  const sources = [...(old?.sources ?? []), ...(duplicate?.sources ?? []), ...(source ? [source] : [])]
  const now = Date.now()
  const item: Item = {
    ...data,
    id: old?.id ?? randomUUID(),
    created: old?.created ?? now,
    updated: now,
    used: old?.used ?? 0,
    revision: (old?.revision ?? 0) + 1,
    confidence: 100,
    sources,
    derived: old ? old.derived && (duplicate?.derived ?? true) : a.op === 'approve',
  }
  if (duplicate) {
    const history = (await tx.all('versions'))
      .filter((v) => v.id === duplicate.id)
      .sort((a, b) => a.revision - b.revision)
    for (const v of history) {
      const revision = item.revision++
      await tx.set('versions', item.id + '/' + revision, {
        ...v,
        action: '合并前 · ' + v.action,
        id: item.id,
        revision,
      })
    }
    await tx.erase(duplicate.id)
  }
  await tx.save(
    item,
    duplicate
      ? '合并'
      : a.op === 'approve'
        ? '确认建议'
        : !old
          ? '新增'
          : old.enabled !== item.enabled
            ? item.enabled
              ? '启用'
              : '停用'
            : old.locked !== item.locked
              ? item.locked
                ? '锁定'
                : '解锁'
              : '编辑',
  )
  check()
  if (source) requireThat(dir.scope(owner, source.session))
}
