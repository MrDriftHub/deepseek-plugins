import { createWriteStream } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { readArchive } from './archives.js'
import { defaultChunking, fileName, missing, newId, RagError, requireValue, string, visibilityOf, WriteQueue } from './state.js'
import { active, canRetry, compareTasks, day, movable, needsBytes, queueKey, stagingBytes, tasks, upgradeJob } from './import-records.js'
import { ARCHIVE_EXPANDED_LIMIT, MiB, uploadKind, uploadLimit } from './upload-formats.js'

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const fileError = '文件暂未入库，请稍后重试'

function importId(id) {
  requireValue(typeof id === 'string' && uuid.test(id) && id.length === 36, 400, '上传任务标识无效')
  return id
}

export function importSource(value) {
  const name = string(value, 180, '文件名')
  requireValue(!/[\\/\u0000-\u001f\u007f]/u.test(name), 400, '文件名无效')
  const kind = uploadKind(name)
  requireValue(kind, 415, '请选择支持的文档或压缩包')
  return { name, kind }
}

export class Imports {
  constructor(service, root, { authorized, removed, warn, extract = readArchive }) {
    this.service = service
    this.jobs = service.repo.imports
    this.order = service.repo.importOrder
    Object.assign(this, { root, authorized, removed, warn, extract })
    this.writer = new WriteQueue()
    this.lifetime = new AbortController()
    this.receiving = new Map()
    this.cursor = 0
  }

  async start() {
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    for (const record of this.records()) {
      const job = upgradeJob(record)
      if (job !== record) await this.jobs.put(job.id, job)
      this.cursor = Math.max(this.cursor, job.completedAt || 0, ...job.entries.map((entry) => entry.completedAt || 0))
    }
    await this.clean()
    this.timer = setInterval(() => this.kick(), 60_000).unref()
    this.kick()
  }

  async close() {
    clearInterval(this.timer)
    this.lifetime.abort()
    await Promise.allSettled([this.worker, ...Array.from(this.receiving.values(), ({ work }) => work)])
    await this.writer.tail
  }

  records() {
    return Array.from(this.jobs.entries(), ([, job]) => job)
  }

  path(id) {
    return join(this.root, importId(id) + '.upload')
  }

  async submit(actor, input, receive, check, requestSignal) {
    const id = importId(input.id)
    const visibility = visibilityOf(input.visibility)
    const { name, kind } = importSource(input.name)
    const limit = uploadLimit(kind)
    const { libraryId } = input
    const signal = AbortSignal.any([requestSignal, this.lifetime.signal])
    check()
    this.service.uploadLibrary(actor, libraryId, visibility)
    const cursor = this.cursor
    const prior = this.jobs.get(id)
    if (prior) {
      if (prior.authorId !== actor.id || prior.libraryId !== libraryId) missing()
      requireValue(prior.name === name && prior.visibility === visibility, 409, '请重新选择文件后上传')
      return { id, cursor }
    }
    const staged = this.records().map((job) => ({ job, bytes: stagingBytes(job) })).filter((item) => item.bytes > 0)
    const reservation = limit + (kind === 'archive' ? ARCHIVE_EXPANDED_LIMIT : 0)
    const receiving = Array.from(this.receiving.values())
    requireValue(!this.receiving.has(id), 409, '该文件正在上传')
    requireValue(receiving.length < 8, 429, '上传繁忙，请稍后重试')
    requireValue(
      staged.filter(({ job }) => job.authorId === actor.id).length +
        receiving.filter((item) => item.authorId === actor.id).length < 30,
      429,
      '当前账号的上传队列已满',
    )
    requireValue(
      staged.reduce((sum, item) => sum + item.bytes, reservation) +
        receiving.reduce((sum, item) => sum + item.limit, 0) <= 512 * MiB &&
        staged.length + receiving.length < 150,
      429,
      '上传队列已满，请稍后重试',
    )
    const work = this.stage(
      { id, libraryId, visibility, name, kind, origin: input.origin === 'workspace' ? 'workspace' : 'local', authorId: actor.id, author: actor.name },
      receive,
      limit,
      () => {
        signal.throwIfAborted()
        check()
        this.service.uploadLibrary(actor, libraryId, visibility)
      },
      signal,
    )
    this.receiving.set(id, { authorId: actor.id, limit: reservation, work })
    try {
      await work
      return { id, cursor }
    } finally {
      this.receiving.delete(id)
      this.kick()
    }
  }

  async stage(job, receive, limit, check, signal) {
    const path = this.path(job.id)
    let size = 0
    try {
      await pipeline(
        async function* () {
          for await (const part of await receive(limit, signal)) {
            signal.throwIfAborted()
            size += part.length
            requireValue(size <= limit, 413, `文件大小超过 ${limit / MiB} MiB`)
            yield part
          }
        },
        createWriteStream(path, { flags: 'wx', mode: 0o600, flush: true }),
        { signal },
      )
      requireValue(size > 0, 400, '文件为空')
      await this.writer.run(async () => {
        check()
        const time = Date.now()
        const created = this.records().reduce((next, row) => Math.max(next, row.created + 1), time)
        await this.jobs.put(job.id, {
          ...job, size, created, updated: time, fileQueue: true,
          status: job.kind === 'document' ? 'expanded' : 'queued', staged: true, attempts: 1,
          chunking: this.service.repo.settings.get().chunking || defaultChunking,
          entries: job.kind === 'document'
            ? [{ ordinal: 0, docId: newId(), name: job.name, state: 'pending', size, attempts: 1 }]
            : [],
        })
      })
      return { id: job.id }
    } finally {
      if (!this.jobs.get(job.id)) await rm(path, { force: true }).catch(() => this.warn())
    }
  }

  ordered(rows, key) {
    const ranks = new Map((this.order.get(key) || []).map((id, index) => [id, index]))
    const rank = (task) => ranks.get(task.id) ?? ranks.get(task.job.id) ?? Infinity
    return rows.sort((a, b) => rank(a) - rank(b) || compareTasks(a, b))
  }

  list(actor, libraryId, after) {
    this.service.library(actor, libraryId)
    const records = this.records().filter((job) => job.libraryId === libraryId && job.authorId === actor.id)
    const rows = records.flatMap(tasks)
    const fixed = rows.filter((row) => row.status === 'processing')
    const waiting = this.ordered(rows.filter((row) => movable(row.status)), queueKey({ libraryId, authorId: actor.id }))
    const jobs = [...fixed, ...waiting].map((row, index) => {
      const record = row.entry || row.job
      return {
        id: row.id, name: record.name, kind: row.entry ? 'document' : row.job.kind,
        source: row.entry && row.job.kind === 'archive' ? row.job.name : row.job.origin === 'workspace' ? '当前工作区' : '直接上传',
        status: row.status, message: record.message, attempts: record.attempts || 1,
        updated: record.completedAt || row.job.updated, entries: [], // Older Web tabs expect the details array.
        canRetry: canRetry(row), canMoveUp: index > fixed.length,
        canMoveDown: index >= fixed.length && index < fixed.length + waiting.length - 1,
      }
    })
    const events = []
    if (after != null && Number.isSafeInteger(Number(after)) && Number(after) >= 0) {
      for (const row of rows) {
        const at = (row.entry || row.job).completedAt
        if (at > Number(after) && ['finished', 'failed'].includes(row.status))
          events.push({ id: row.id, status: row.status })
      }
    }
    return { count: jobs.filter((job) => active(job.status)).length, jobs, events, cursor: this.cursor }
  }

  current(task) {
    const job = this.jobs.get(task.job.id)
    return job && tasks(job).find((row) => row.id === task.id)
  }

  memberPath(job, ordinal) {
    return join(this.root, importId(job.id) + '.' + ordinal + '.member')
  }

  taskPath(task) {
    return task.entry && task.job.kind === 'archive'
      ? this.memberPath(task.job, task.entry.ordinal) : this.path(task.job.id)
  }

  async update(task, status, change = {}) {
    const { job, entry } = task
    const updated = Date.now()
    const completedAt = status === 'finished' || status === 'failed' ? Math.max(this.cursor + 1, updated) : undefined
    let next
    if (entry) {
      const state = status === 'queued' ? 'pending' : status === 'finished' ? 'saved' : status
      const item = { ...entry, ...change, state, completedAt }
      next = { ...job, updated, entries: job.entries.map((old) => old.ordinal === entry.ordinal ? item : old) }
      if (job.kind === 'document') next.staged = needsBytes({ job: next, entry: item, status })
    } else {
      next = { ...job, ...change, status, updated, completedAt }
      next.staged = needsBytes({ job: next, status })
    }
    await this.jobs.put(job.id, next)
    if (completedAt) this.cursor = completedAt
    return this.current(task)
  }

  async action(actor, { id, action }, check) {
    importId(id)
    const cursor = this.cursor
    await this.writer.run(async () => {
      check()
      const records = this.records().filter((job) => job.authorId === actor.id)
      const task = records.flatMap(tasks).find((row) => row.id === id)
      if (!task || (!active(task.status) && task.status !== 'failed')) missing()
      const { job } = task
      this.service.library(actor, job.libraryId)
      if (action === 'remove') {
        await this.update(task, 'removed')
        if (this.running?.id === id) this.running.controller.abort()
        else await this.discard(this.taskPath(task))
      } else if (action === 'retry') {
        requireValue(canRetry(task), 409, '该任务已无法重试，请重新上传')
        this.service.uploadLibrary(actor, job.libraryId, job.visibility)
        await this.update(task, 'queued', {
          attempts: (task.entry || job).attempts + 1, message: undefined, retryable: undefined,
        })
      } else {
        requireValue(action === 'up' || action === 'down', 400, '上传队列操作无效')
        requireValue(movable(task.status), 409, '正在处理的文件无法调整顺序')
        const key = queueKey(job)
        const rows = records.filter((other) => queueKey(other) === key).flatMap(tasks)
        const ordered = this.ordered(rows.filter((row) => movable(row.status) || row.status === 'processing'), key)
        const waiting = ordered.filter((row) => movable(row.status))
        const neighbor = waiting[waiting.findIndex((row) => row.id === id) + (action === 'up' ? -1 : 1)]
        if (!neighbor) return
        // A running file keeps its slot if it fails while siblings are being reordered.
        const from = ordered.findIndex((row) => row.id === id)
        const to = ordered.indexOf(neighbor)
        ordered[to] = ordered[from]
        ordered[from] = neighbor
        await this.order.put(key, ordered.map((row) => row.id))
      }
    })
    this.kick()
    return { cursor }
  }

  kick() {
    if (this.lifetime.signal.aborted) return
    this.wake = true
    if (this.worker) return
    this.worker = this.run().catch(() => this.warn()).finally(() => {
      this.worker = undefined
      if (this.wake) this.kick()
    })
  }

  async run() {
    while (this.wake && !this.lifetime.signal.aborted) {
      this.wake = false
      await this.writer.run(() => this.clean())
      while (!this.lifetime.signal.aborted) {
        const task = await this.writer.run(() => this.take())
        if (!task) break
        await this.process(task)
      }
    }
  }

  async take() {
    const groups = new Map()
    for (const job of this.records()) {
      if (this.authorized(job.authorId) === undefined) continue
      for (const task of tasks(job)) {
        if (task.status === 'processing') return task
        if (task.status !== 'queued') continue
        const key = queueKey(job)
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push(task)
      }
    }
    const heads = Array.from(groups, ([key, rows]) => this.ordered(rows, key)[0]).sort(compareTasks)
    if (heads[0]) return this.update(heads[0], 'processing')
  }

  async process(task) {
    const { job, entry } = task
    const controller = new AbortController()
    this.running = { id: task.id, controller }
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal, this.service.signal, AbortSignal.timeout(180_000)])
    const actor = { id: job.authorId, name: job.author }
    const check = () => {
      signal.throwIfAborted()
      requireValue(this.current(task)?.status === 'processing', 409, '上传任务已移除')
      requireValue(this.authorized(actor.id), 403, '上传账号权限已变更')
      this.service.uploadLibrary(actor, job.libraryId, job.visibility)
    }
    try {
      check()
      if (!entry) {
        await this.expand(job, signal, check)
      } else {
        const bytes = await readFile(this.taskPath(task), { signal })
        await this.service.upload(actor, job.libraryId, fileName(entry.name), job.visibility, bytes, check, signal,
          { docId: entry.docId, importId: job.id, chunking: job.chunking })
        await this.writer.run(async () => {
          const current = this.current(task)
          if (current?.status === 'processing') await this.update(current, 'finished')
        })
      }
    } catch (e) {
      if (!this.lifetime.signal.aborted && !this.service.signal.aborted) await this.writer.run(async () => {
        const current = this.current(task)
        if (current?.status !== 'processing') return
        const retryable = !this.removed(job.authorId) &&
          (e instanceof RagError ? e.status >= 500 || [409, 429].includes(e.status) : e.code !== 'ENOENT')
        await this.update(current, 'failed', { retryable, message: e instanceof RagError ? e.message : fileError })
      })
    } finally {
      this.running = undefined
      const current = this.current(task)
      if (!current || !needsBytes(current)) await this.discard(this.taskPath(task))
    }
  }

  async expand(job, signal, check) {
    const entries = new Map(job.entries.map((entry) => [entry.ordinal, entry]))
    const settled = job.entries.filter((entry) => ['saved', 'skipped', 'removed'].includes(entry.state) ||
      (entry.state === 'failed' && !entry.retryable)).map((entry) => entry.ordinal)
    const written = []
    let committed = false
    try {
      await this.extract(this.path(job.id), job.name, settled, signal, async (member) => {
        check()
        const old = entries.get(member.ordinal)
        const entry = {
          ordinal: member.ordinal, name: member.name, docId: old?.docId || newId(), attempts: old?.attempts || 1,
          state: old?.state === 'failed' || member.reason ? 'failed' : 'pending',
          message: member.reason || old?.message, retryable: !member.reason && old?.retryable,
          size: member.bytes?.length || 0, completedAt: old?.completedAt,
        }
        if (member.bytes) {
          const path = this.memberPath(job, member.ordinal)
          written.push(path)
          await writeFile(path, member.bytes, { mode: 0o600, flush: true, signal })
        }
        entries.set(entry.ordinal, entry)
      })
      requireValue(entries.size, 422, '压缩包中没有可导入的文档')
      await this.writer.run(async () => {
        check()
        const members = Array.from(entries.values()).sort((a, b) => a.ordinal - b.ordinal)
        const at = Math.max(this.cursor + 1, Date.now())
        for (const member of members) {
          if (member.state === 'skipped') member.state = 'failed'
          if (member.state === 'failed' && !member.completedAt) member.completedAt = at
        }
        // One durable write publishes every member only after its bytes have reached disk.
        await this.jobs.put(job.id, { ...job, updated: Date.now(), status: 'expanded', staged: false,
          entries: members, message: undefined, retryable: undefined, completedAt: undefined })
        this.cursor = Math.max(this.cursor, at)
        committed = true
      })
    } finally {
      if (!committed) await Promise.all(written.map((path) => this.discard(path)))
    }
  }

  async discard(path) {
    await rm(path, { force: true }).catch(() => this.warn())
  }

  async clean() {
    const time = Date.now()
    const keep = new Set()
    for (const id of this.receiving.keys()) keep.add(this.path(id))
    const orderedKeys = new Set()
    for (const job of this.records()) {
      if (this.removed(job.authorId) || !this.service.repo.libraries.get(job.libraryId)) {
        await this.jobs.delete(job.id)
        continue
      }
      const rows = tasks(job)
      if (rows.some((row) => movable(row.status) || row.status === 'processing')) orderedKeys.add(queueKey(job))
      if (rows.every((row) => row.status === 'removed' || row.status === 'finished') && job.updated + 7 * day <= time) {
        await this.jobs.delete(job.id)
        continue
      }
      for (const row of rows) if (needsBytes(row, time)) keep.add(this.taskPath(row))
      if (job.staged && !keep.has(this.path(job.id))) await this.jobs.put(job.id, { ...job, staged: false })
    }
    for (const [key] of this.order.entries()) if (!orderedKeys.has(key)) await this.order.delete(key)
    for (const name of await readdir(this.root)) {
      if (!/^[a-f0-9-]{36}(?:\.upload|\.\d+\.member)$/.test(name)) continue
      const path = join(this.root, name)
      if (!keep.has(path) && !this.receiving.has(name.slice(0, 36))) await this.discard(path)
    }
  }
}
