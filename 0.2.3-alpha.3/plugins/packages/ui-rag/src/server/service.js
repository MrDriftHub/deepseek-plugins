import {
  canRead,
  choice,
  defaultChunking,
  extension,
  fileName,
  MAX_BYTES,
  missing,
  newId,
  now,
  ownerOf,
  RagError,
  requireValue,
  string,
  visibilityOf,
  WriteQueue,
} from './state.js'
import { digest, fileReference, referenceId } from './originals.js'
import { retireAccounts } from './retirement.js'
import { purgeLibrary } from './library-deletion.js'
import { embed, indexKey } from './embeddings.js'
import { parseDocument } from './parse.js'
import { rerank } from './rerank.js'
import { fuse } from './retrieval.js'
import { DomainChunks } from './chunks.js'
import { RagSettings, settingsView } from './settings.js'
import { ledgerStore, sameVectorDestination, vectorStores, VectorAccess, withVectors } from './vectors.js'

const rows = (table) => Array.from(table.entries(), (entry) => entry[1])
const readableDoc = (doc) =>
  doc && doc.retiredAt === undefined && !['uploading', 'moving', 'deleting', 'archived'].includes(doc.status)
const generationOf = (doc) => doc.generation || doc.id
const safeError = (e) => (e instanceof RagError ? e.message : '处理失败，请检查文件服务后重试')

export class KnowledgeBase {
  constructor(
    repo,
    files,
    credentials,
    { engines = vectorStores, parse = parseDocument, lifecycle, administrator } = {},
  ) {
    Object.assign(this, { repo, files, engines, parse, lifecycle, administrator })
    this.finalizingLibraries = new Set()
    this.config = new RagSettings(repo, credentials, engines, this.finalizingLibraries)
    this.vectorAccess = new VectorAccess(engines)
    this.writer = new WriteQueue()
    this.chunks = repo.chunks.hydrate ? repo.chunks : new DomainChunks(repo.chunks)
    this.lifetime = new AbortController()
    this.signal = this.lifetime.signal
    this.worker = null
    this.maintenance = null
    this.deletions = new Map()
    this.deletionErrors = new Map()
    this.indexTasks = new Set()
    this.wake = false
  }
  library(user, id, owner = false, allowDeleting = false) {
    const lib = this.repo.libraries.get(id)
    if (!canRead(lib, user.id) || (lib.closing && ownerOf(lib) !== user.id)) missing()
    if (lib.deleting && !(allowDeleting && ownerOf(lib) === user.id)) missing()
    if (owner && ownerOf(lib) !== user.id) throw new RagError(403, '无权修改此知识库')
    return lib
  }
  document(user, id, owner = false) {
    const doc = this.repo.docs.get(id)
    if (!canRead(doc, user.id)) missing()
    const lib = this.library(user, doc.libraryId, owner)
    if (!this.hasPublication(doc) || ((!this.published(doc) || lib.closing) && !owner)) missing()
    return doc
  }
  hasPublication(doc) {
    // Older documents lack the explicit marker. A generation can already have partial
    // chunks after a failed first vector build, so its ID alone does not prove success.
    return !!doc && (doc.published ?? (doc.status === 'ready' || !!doc.indexKey || !!(doc.generation && doc.rebuild)))
  }
  indexable(doc) {
    return readableDoc(doc) && !this.repo.libraries.get(doc.libraryId)?.deleting && this.currentStorage(doc)
  }
  currentStorage(doc) {
    return !this.files.adopt || doc.storage === (this.files.storage || 'managed')
  }
  published(doc) {
    return this.hasPublication(doc) && this.indexable(doc)
  }
  listed(doc, userId) {
    return canRead(doc, userId) && this.hasPublication(doc) &&
      (this.indexable(doc) || ownerOf(doc) === userId)
  }
  backgroundIndex(doc) {
    return this.indexable(doc) && (this.hasPublication(doc) || (!this.importQueue && !doc.importId))
  }
  list(user) {
    const disabled = new Set(this.repo.excluded.get(user.id) || [])
    const counts = new Map()
    for (const doc of rows(this.repo.docs)) {
      if (this.listed(doc, user.id))
        counts.set(doc.libraryId, 1 + (counts.get(doc.libraryId) || 0))
    }
    return rows(this.repo.libraries)
      .filter((lib) => canRead(lib, user.id) && (!(lib.closing || lib.deleting) || ownerOf(lib) === user.id))
      .map((lib) => ({
        id: lib.id,
        name: lib.name,
        description: lib.description,
        author: lib.author,
        visibility: lib.visibility,
        owned: ownerOf(lib) === user.id,
        enabled: !lib.deleting && !disabled.has(lib.id),
        deleting: !!lib.deleting,
        deletionError: this.deletionErrors.get(lib.id),
        count: counts.get(lib.id) || 0,
        closing: !!lib.closing,
      }))
  }
  docs(user, libId) {
    const lib = this.library(user, libId)
    return this.listedDocuments(user, libId).map(doc => this.documentView(doc, ownerOf(lib) === user.id))
  }
  listedDocuments(user, libId) {
    return rows(this.repo.docs)
      .filter((doc) => doc.libraryId === libId && this.listed(doc, user.id))
      .sort((a, b) => b.updated.localeCompare(a.updated) || a.id.localeCompare(b.id))
  }
  documentView(doc, owned) {
    return {
      id: doc.id, name: doc.name, author: doc.author, owned, visibility: doc.visibility, updated: doc.updated,
      status: !this.currentStorage(doc) && readableDoc(doc) ? 'moving' : doc.status,
      rebuilding: !!doc.rebuild, textOnly: doc.status === 'ready' && !doc.indexKey,
      message: owned ? doc.message : undefined,
    }
  }
  async documentPage(user, libId, requestedPage, requestedSize) {
    const lib = this.library(user, libId)
    const page = Number(requestedPage ?? 1)
    const pageSize = Number(requestedSize ?? 20)
    requireValue(Number.isSafeInteger(page) && page >= 1, 400, '页码无效')
    requireValue(Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 100, 400, '每页条数须为 1 至 100')
    if (this.repo.metadata) {
      const storage = this.files.adopt ? this.files.storage || 'managed' : null
      const result = await this.repo.metadata.documentPage(lib.id, user.id, storage, page, pageSize)
      const owned = ownerOf(this.library(user, lib.id)) === user.id && result.owned
      return { total: result.total, page: result.page, pageSize, documents: result.documents.map(doc => this.documentView(doc, owned)) }
    }
    const visible = this.listedDocuments(user, lib.id)
    const last = Math.max(1, Math.ceil(visible.length / pageSize))
    const current = Math.min(page, last)
    const documents = visible.slice((current - 1) * pageSize, current * pageSize)
      .map(doc => this.documentView(doc, ownerOf(lib) === user.id))
    return { documents, total: visible.length, page: current, pageSize }
  }
  async libraryAction(user, action, input, check) {
    return this.writer.run(async () => {
      check()
      const old = action === 'create' ? null : this.library(user, input.id, action !== 'toggle', action === 'delete')
      if (action === 'toggle') {
        requireValue(typeof input.enabled === 'boolean', 400, '开关状态无效')
        const excluded = new Set(this.repo.excluded.get(user.id) || [])
        if (input.enabled) excluded.delete(old.id)
        else excluded.add(old.id)
        await this.repo.excluded.put(user.id, [...excluded])
        return { id: old.id }
      }
      if (action === 'delete') {
        if (!old.deleting) await this.repo.libraries.put(old.id, { ...old, deleting: true, rebuildJob: undefined })
        this.resumeDeletion(old.id)
        return { id: old.id, deleting: true }
      }
      const documents = old
        ? rows(this.repo.docs).filter((d) => d.libraryId === old.id && d.retiredAt === undefined)
        : []
      choice(action, ['create', 'edit'], '知识库操作')
      const visibility = visibilityOf(input.visibility)
      const lib = {
        ...old,
        id: old?.id || newId(),
        authorId: old?.authorId || user.id,
        author: old?.author || user.name,
        name: string(input.name, 100, '名称'),
        description: string(input.description, 1000, '简介'),
        updated: now(),
        visibility,
      }
      if (old && (old.closing || old.visibility !== visibility)) {
        requireValue(!old.closing || old.visibility === visibility, 409, '请先完成库的可见范围变更')
        requireValue(documents.every(d => !['deleting', 'uploading'].includes(d.status)), 409, '请先完成库内正在处理的文件操作')
        // Historical libraries may contain private originals owned by a different account.
        // A library edit never transfers or publishes those originals.
        requireValue(documents.every(d => ownerOf(d) === user.id || (d.visibility === 'public' && !d.target)),
          409, '库内含其他账号的历史私有文件，无法变更可见范围')
        await this.repo.libraries.put(lib.id, { ...lib, closing: true })
        await this.finishVisibilityChange(lib, this.signal)
      } else await this.repo.libraries.put(lib.id, lib)
      return { id: lib.id }
    })
  }
  async finishVisibilityChange(lib, signal) {
    for (let doc of rows(this.repo.docs).filter(d => d.libraryId === lib.id && d.retiredAt === undefined)) {
      if (ownerOf(doc) !== ownerOf(lib)) {
        requireValue(doc.visibility === 'public' && !doc.target, 409, '库内含其他账号的历史私有文件，无法变更可见范围')
        if (lib.visibility === 'private') {
          // Public originals have no account component. Keep authorship, and place
          // the new private copy in the current library owner's managed space.
          doc = { ...doc, ownerId: ownerOf(lib), sshHome: undefined }
          await this.repo.docs.put(doc.id, doc)
        }
      }
      if (doc.visibility !== lib.visibility || doc.target) await this.move(doc, lib.visibility, signal)
    }
    await this.repo.libraries.put(lib.id, { ...lib, closing: false })
  }
  uploadLibrary(user, libId, visibility) {
    const lib = this.library(user, libId, true)
    requireValue(!lib.closing, 409, '知识库正在调整可见范围')
    requireValue(visibility === undefined || visibility === lib.visibility, 409, '文件可见范围须与知识库一致')
    return lib
  }
  async upload(user, libId, name, visibility, bytes, check, signal, reservation) {
    name = fileName(name)
    requireValue(bytes.length > 0 && bytes.length <= MAX_BYTES, 413, '文件大小须在 1 字节至 8 MiB 之间')
    const id = await this.writer.run(async () => {
      check()
      visibility = this.uploadLibrary(user, libId, visibility).visibility
      const old = reservation && this.repo.docs.get(reservation.docId)
      if (old) {
        requireValue(
          old.importId === reservation.importId && old.authorId === user.id && old.libraryId === libId && old.visibility === visibility,
          409,
          '导入标识冲突',
        )
        if (this.indexable(old)) return old.id
        requireValue(old.status === 'uploading' && old.digest === digest(bytes), 409, '文件正在恢复，请稍后重试')
      }
      let doc = old || {
        id: reservation?.docId || newId(),
        importId: reservation?.importId,
        storage: this.files.storage || 'managed',
        libraryId: libId,
        name,
        visibility,
        authorId: user.id,
        author: user.name,
        updated: now(),
        size: bytes.length,
        digest: digest(bytes),
        chunking: reservation?.chunking || this.repo.settings.get().chunking || defaultChunking,
        published: false,
        status: 'uploading',
      }
      doc = this.files.prepare?.(doc, visibility) || doc
      if (!old || doc !== old) await this.repo.docs.put(doc.id, doc)
      try {
        await this.files.write(doc, visibility, bytes, signal)
        check()
        signal.throwIfAborted()
        await this.repo.docs.put(doc.id, { ...doc, status: 'queued' })
      } catch (e) {
        await this.repo.docs.put(doc.id, { ...doc, status: 'deleting' })
        try {
          await this.finishDelete(doc)
        } catch {
          /* the durable deletion is retried on restart */
        }
        throw e
      }
      return doc.id
    })
    if (!reservation) this.kick()
    return { id }
  }

  importDocument(job, entry) {
    const doc = this.repo.docs.get(entry.docId)
    if (doc) requireValue(doc.libraryId === job.libraryId && doc.authorId === job.authorId &&
      (!doc.importId || doc.importId === job.id), 409, '导入标识冲突')
    return doc
  }
  async claimImport(job, entry) {
    return this.writer.run(async () => {
      const doc = this.importDocument(job, entry)
      if (doc && !doc.importId && !this.hasPublication(doc))
        await this.repo.docs.put(doc.id, { ...doc, importId: job.id, published: false })
    })
  }
  async indexImport(actor, job, entry, check, signal, { retry = false } = {}) {
    check()
    const doc = this.importDocument(job, entry)
    this.uploadLibrary(actor, job.libraryId, doc?.visibility || job.visibility)
    requireValue(doc && doc.importId === job.id && actor.id === job.authorId, 409, '找不到待入库的文件')
    if (this.hasPublication(doc)) return
    if (doc.status === 'failed' && !retry) throw new RagError(503, doc.message || '索引失败，请重试')
    if (doc.status === 'uploading') {
      await this.writer.run(async () => {
        check()
        const current = this.importDocument(job, entry)
        if (current?.status === 'uploading') await this.recoverUpload(current, signal)
      })
    }
    // A settings change can invalidate an in-flight build. Keep this same
    // reservation and queue position until the new configuration is indexed.
    do {
      check()
      this.uploadLibrary(actor, doc.libraryId, doc.visibility)
      await this.index(doc.id, signal, check)
      check()
      const current = this.importDocument(job, entry)
      if (this.published(current)) return
      if (current?.status !== 'queued') throw new RagError(503, current?.message || '文件尚未入库，请重试')
    } while (this.indexable(this.repo.docs.get(doc.id)))
    throw new RagError(409, '文件操作尚未完成')
  }
  async removeImport(job, entry) {
    if (!entry) return
    return this.writer.run(async () => {
      const doc = this.importDocument(job, entry)
      if (!doc || this.repo.libraries.get(job.libraryId)?.deleting || doc.importId !== job.id || this.hasPublication(doc)) return
      await this.repo.docs.put(doc.id, { ...doc, status: 'deleting' })
      await this.finishDelete(doc)
    })
  }

  async move(doc, to, signal) {
    doc = await this.adopt(doc)
    if (doc.visibility === to && !doc.target) return
    doc = this.files.prepare?.(doc, to) || doc
    this.checkPublication(doc, to)
    // A historical partial copy can live at either endpoint. To restore the
    // original scope, move the tentative copy back, then clear its durable intent.
    const rollback = doc.target && to === doc.visibility
    const changing = rollback ? doc : {
      ...doc, published: this.hasPublication(doc), status: 'moving', target: to, updated: now(),
    }
    if (!rollback) await this.repo.docs.put(doc.id, changing)
    await this.files.move(doc, rollback ? doc.target : doc.visibility, to, signal)
    this.checkPublication(doc, to)
    const { target, message, ...moved } = changing
    await this.repo.docs.put(doc.id, {
      ...moved,
      visibility: to,
      sshHome: to === 'private' ? moved.sshHome : undefined,
      status: !doc.rebuild && doc.indexKey ? 'ready' : 'queued',
    })
    this.kick()
  }
  checkPublication(doc, visibility) {
    // An interrupted private-to-public move can finish copying after the uploader is revoked.
    if (visibility !== 'public') return
    if (doc.visibility === 'private') {
      const library = this.repo.libraries.get(doc.libraryId)
      requireValue(library?.visibility === 'public' && ownerOf(library) === ownerOf(doc),
        409, '历史私有文档由其所有者保管')
    }
    if (!this.lifecycle) return
    const lifecycle = this.lifecycle()
    requireValue(
      lifecycle?.version === 1 && lifecycle.state(ownerOf(doc))?.status === 'active',
      409,
      '账号权限待确认，文档尚未公开',
    )
  }
  resumeDeletion(libraryId) {
    if (this.deletions.has(libraryId) || this.signal.aborted) return
    const work = purgeLibrary(this, libraryId)
      .then(() => this.deletionErrors.delete(libraryId))
      .catch(error => {
        if (!this.signal.aborted) this.deletionErrors.set(libraryId, safeError(error))
      })
      .finally(() => this.deletions.delete(libraryId))
    this.deletions.set(libraryId, work)
  }
  async removeOriginals(doc) {
    await this.files.remove(doc, doc.visibility, this.signal)
    if (doc.target) await this.files.remove(doc, doc.target, this.signal)
    if (!this.currentStorage(doc)) await this.files.removeLegacy?.(doc, this.signal)
  }
  async finishDelete(doc) {
    await this.removeOriginals(doc)
    await this.chunks.delete(generationOf(doc))
    if (doc.rebuild) await this.chunks.delete(doc.rebuild.generation)
    await this.repo.docs.delete(doc.id)
    this.kick()
  }
  async recoverUpload(doc, signal) {
    await this.files.read(doc, doc.visibility, signal)
    this.checkPublication(doc, doc.visibility)
    await this.repo.docs.put(doc.id, { ...doc, status: 'queued' })
  }
  async docAction(user, action, input, check, signal) {
    await this.writer.run(async () => {
      check()
      let doc = this.document(user, input.id, true)
      requireValue(!this.repo.libraries.get(doc.libraryId).closing, 409, '知识库正在调整可见范围')
      const importJob = doc.importId && this.repo.imports?.get(doc.importId)
      requireValue(
        !importJob || importJob.status === 'removed' ||
          !importJob.entries.some((entry) => entry.docId === doc.id && entry.state === 'pending'),
        409,
        '文件正在入库，请稍后操作',
      )
      if (action !== 'delete' && doc.status !== 'deleting') doc = await this.adopt(doc)
      if (action === 'retry' && doc.status === 'uploading') {
        await this.recoverUpload(doc, signal)
        return
      }
      if (action === 'delete' || (action === 'retry' && doc.status === 'deleting')) {
        await this.repo.docs.put(doc.id, { ...doc, status: 'deleting' })
        await this.finishDelete(doc)
        return
      }
      if (action === 'visibility' || (action === 'retry' && doc.status === 'moving')) {
        requireValue(readableDoc(doc) || doc.status === 'moving', 409, '请先完成当前文件操作')
        const to = visibilityOf(doc.target || input.visibility),
          lib = this.library(user, doc.libraryId)
        requireValue(!lib.closing && to === lib.visibility, 409, '文档的可见范围由知识库决定')
        await this.move(doc, to, signal)
        return
      }
      requireValue(readableDoc(doc), 409, '文件操作尚未完成')
      if (action === 'rename') {
        const name = fileName(input.name)
        requireValue(extension(name) === extension(doc.name), 400, '请保留文件扩展名')
        await this.repo.docs.put(doc.id, { ...doc, name, updated: now() })
        return
      }
      choice(action, ['retry'], '文档操作')
      await this.repo.docs.put(doc.id, { ...doc, status: 'queued', message: undefined })
    })
    this.kick()
    return {}
  }
  async original(user, id, check, signal) {
    const doc = this.document(user, id)
    const bytes = await this.files.read(doc, doc.visibility, signal)
    check()
    signal.throwIfAborted()
    const current = this.document(user, id)
    requireValue(
      current.digest === doc.digest && current.visibility === doc.visibility,
      409,
      '文档已更新，请重新打开',
    )
    return { bytes, doc: current }
  }
  async readReference(user, { path, page, offset = 0 }, check, signal) {
    const id = referenceId(path)
    const permitted = () => {
      check()
      signal.throwIfAborted()
      const doc = this.document(user, id)
      if (fileReference(doc) !== path || this.repo.excluded.get(user.id)?.includes(doc.libraryId)) missing()
      return doc
    }
    const doc = permitted()
    requireValue(Number.isSafeInteger(offset) && offset >= 0, 400, '起始位置无效')
    if (page !== undefined)
      requireValue(
        Number.isSafeInteger(page) && page > 0 && extension(doc.name) === 'pdf',
        400,
        '请指定有效的 PDF 页码',
      )
    const { bytes } = await this.original(user, id, permitted, signal)
    const sections = await this.parse(doc.name, bytes, signal, {
      strategy: 'structure',
      size: 1500,
      overlap: 0,
    })
    const current = permitted()
    const selected = page === undefined ? sections : sections.filter((part) => part.page === page)
    const end = offset + 4
    return {
      path,
      name: current.name,
      library: this.library(user, current.libraryId).name,
      author: current.author,
      sections: selected.slice(offset, end),
      ...(end < selected.length ? { nextOffset: end } : {}),
    }
  }
  async settings(tab, body, test, check, signal) {
    if (!tab) return settingsView(this.repo.settings.get(), this.engines)
    const result = await this.writer.run(async () => {
      check()
      const saved = await this.config.update(tab, body, test, signal, check)
      if (!test && (tab === 'model' || tab === 'store')) {
        for (const doc of rows(this.repo.docs))
          if (doc.status === 'failed' && this.backgroundIndex(doc)) await this.repo.docs.put(doc.id, { ...doc, status: 'queued' })
      }
      return saved
    })
    if (!test && (tab === 'model' || tab === 'store')) this.kick()
    return result
  }
  async rebuildLibrary(user, id, check) {
    await this.writer.run(async () => {
      check()
      const lib = this.library(user, id, true)
      requireValue(!lib.closing, 409, '知识库正在调整可见范围')
      const chunking = this.repo.settings.get().chunking || defaultChunking
      const targets = rows(this.repo.docs)
        .filter((doc) => doc.libraryId === id && this.published(doc))
        .map((doc) => ({ id: doc.id, generation: newId() }))
      const pending = { ...lib, rebuildJob: { chunking, targets } }
      await this.repo.libraries.put(id, pending)
      await this.scheduleRebuild(pending)
    })
    this.kick()
    return {}
  }
  async scheduleRebuild(lib) {
    const { rebuildJob, ...rest } = lib
    for (const { id, generation } of rebuildJob.targets) {
      const doc = this.repo.docs.get(id)
      if (
        !doc ||
        doc.libraryId !== lib.id ||
        !this.hasPublication(doc) ||
        doc.status === 'deleting' ||
        doc.retiredAt !== undefined ||
        doc.generation === generation ||
        doc.rebuild?.generation === generation
      )
        continue
      await this.repo.docs.put(id, {
        ...doc,
        published: true,
        rebuild: { generation, chunking: rebuildJob.chunking },
        status: readableDoc(doc) ? 'queued' : doc.status,
        message: undefined,
      })
    }
    await this.repo.libraries.put(lib.id, rest)
  }
  async adopt(doc) {
    if (this.currentStorage(doc)) return doc
    const prepared = this.files.prepare?.(doc, doc.visibility === 'private' ? 'private' : doc.target) || doc
    if (prepared !== doc) {
      doc = prepared
      await this.repo.docs.put(doc.id, doc)
    }
    await this.files.adopt(doc, this.signal)
    const managed = { ...doc, storage: this.files.storage || 'managed' }
    await this.repo.docs.put(doc.id, managed)
    return managed
  }
  maintain(time = Date.now(), restarting = false) {
    if (this.maintenance || this.signal.aborted) return this.maintenance
    this.maintenance = this.writer
      .run(async () => {
        if (restarting) {
          for (const [key, record] of this.repo.vectors.entries()) {
            const doc = !record.libraryId && this.repo.docs.get(record.docId)
            if (doc) await this.repo.vectors.put(key, { ...record, libraryId: doc.libraryId })
          }
        }
        await retireAccounts(this, this.lifecycle?.(), this.administrator, time)
        for (let doc of rows(this.repo.docs)) {
          this.signal.throwIfAborted()
          if (doc.retiredAt !== undefined || this.repo.libraries.get(doc.libraryId)?.deleting) continue
          try {
            if (doc.status === 'deleting') {
              await this.finishDelete(doc)
              continue
            }
            doc = await this.adopt(doc)
            if (doc.status === 'uploading') await this.recoverUpload(doc, this.signal)
            else if (doc.status === 'moving') {
              const library = this.repo.libraries.get(doc.libraryId)
              const restorePrivate = doc.target === 'public' && doc.visibility === 'private' &&
                (library?.visibility !== 'public' || ownerOf(library) !== ownerOf(doc))
              await this.move(doc, restorePrivate ? 'private' : doc.target, this.signal)
            }
            else if (restarting && doc.status === 'indexing')
              await this.repo.docs.put(doc.id, { ...doc, status: 'queued' })
          } catch {
            /* Keep the intent and retry when the file service is available. */
          }
        }
        for (let lib of rows(this.repo.libraries)) {
          if (lib.deleting) {
            this.resumeDeletion(lib.id)
            continue
          }
          if (lib.retiredAt !== undefined) continue
          if (lib.rebuildJob) {
            await this.scheduleRebuild(lib)
            lib = this.repo.libraries.get(lib.id)
          }
          if (lib.closing) {
            try {
              await this.finishVisibilityChange(lib, this.signal)
            } catch {
              /* edit retries the remaining moves */
            }
          }
        }
      })
      .then(() => this.kick())
      .finally(() => {
        this.maintenance = null
      })
    return this.maintenance
  }
  start() {
    return this.maintain(Date.now(), true)
  }
  kick() {
    if (this.signal.aborted) return
    this.wake = true
    if (this.worker) return
    this.worker = Promise.resolve()
      .then(async () => {
        while (this.wake && !this.signal.aborted) {
          this.wake = false
          const config = this.repo.settings.get(),
            key = indexKey(config)
          for (const doc of rows(this.repo.docs)) {
            if (this.signal.aborted) break
            if (
              this.backgroundIndex(doc) &&
              (doc.status === 'queued' ||
                (doc.status !== 'indexing' && doc.pending !== key && doc.indexKey !== key))
            )
              await this.index(doc.id)
          }
          if (!this.signal.aborted) await this.collect()
        }
      })
      .catch(() => {})
      .finally(() => {
        this.worker = null
        if (this.wake && !this.signal.aborted) this.kick()
      })
  }
  async index(id, signal = this.signal, checkImport) {
    const libraryId = this.repo.docs.get(id)?.libraryId
    if (!libraryId || this.repo.libraries.get(libraryId)?.deleting) return
    const controller = new AbortController()
    const work = this.buildIndex(id, AbortSignal.any([signal, controller.signal]), checkImport)
    const task = { libraryId, controller, work }
    this.indexTasks.add(task)
    try {
      return await work
    } finally {
      this.indexTasks.delete(task)
    }
  }
  async buildIndex(id, signal, checkImport) {
    const check = checkImport ?? (() => {})
    const config = this.repo.settings.get(),
      key = indexKey(config)
    const doc = await this.writer.run(async () => {
      const current = this.repo.docs.get(id)
      signal.throwIfAborted()
      check()
      if (!this.indexable(current) || this.repo.libraries.get(current.libraryId)?.closing) return
      // On retry give partially written vector batches a fresh destination.
      let rebuild = current.rebuild
      if (rebuild && (await this.chunks.count(rebuild.generation))) rebuild = { ...rebuild, generation: newId() }
      const next = { ...current, published: this.hasPublication(current), rebuild, status: 'indexing', pending: key, message: undefined }
      await this.repo.docs.put(id, next)
      return next
    })
    if (!doc) return
    const generation = doc.rebuild?.generation || generationOf(doc)
    const chunking = doc.rebuild?.chunking || doc.chunking || defaultChunking
    const currentTask = () => {
      signal.throwIfAborted()
      check()
      const current = this.repo.docs.get(id)
      return (
        !this.repo.libraries.get(doc.libraryId)?.deleting && current?.status === 'indexing' &&
        current.pending === key &&
        (current.rebuild?.generation || generationOf(current)) === generation
      )
    }
    let failure,
      message,
      vectorReady = false
    try {
      let chunks = await this.chunks.get(generation)
      let credential
      const embedTexts = async (texts) => {
        credential ??= this.config.key(config.model)
        return embed(config.model, await credential, texts, signal)
      }
      if (!chunks) {
        chunks = await this.parse(
          doc.name,
          await this.files.read(doc, doc.visibility, signal),
          signal,
          chunking,
          config.model.dimension ? embedTexts : undefined,
        )
        await this.writer.run(async () => {
          requireValue(currentTask(), 409, '文档已更新')
          await this.chunks.put(generation, chunks, doc)
        })
      }
      if (config.model.dimension) {
        const storeKey = await this.config.key(config.store)
        await this.writer.run(async () => {
          requireValue(currentTask(), 409, '文档已更新')
          await this.repo.vectors.put(generation + '-' + key, {
            docId: id,
            libraryId: doc.libraryId,
            generation,
            key,
            dimension: config.model.dimension,
            store: ledgerStore(config.store),
          })
        })
        await this.vectorAccess.use(config.store, storeKey, async (store) => {
          for (let start = 0; start < chunks.length; start += 32) {
            requireValue(currentTask(), 409, '文档已更新')
            const vectors = await embedTexts(chunks.slice(start, start + 32).map((c) => c.text))
            requireValue(currentTask(), 409, '文档已更新')
            await store.put(config.namespace, key, generation, config.model.dimension, vectors, start)
          }
        })
        vectorReady = true
      }
    } catch (e) {
      failure = e
      message = safeError(e)
    }
    if (this.signal.aborted) return
    const publish = () => this.writer.run(async () => {
      if (!currentTask()) return
      const d = this.repo.docs.get(id),
        changed = indexKey(this.repo.settings.get()) !== key
      const status = changed ? 'queued' : message ? 'failed' : 'ready'
      if (d.rebuild && (changed || message)) {
        await this.repo.docs.put(id, { ...d, status, message })
      } else {
        await this.repo.docs.put(id, {
          ...d,
          status,
          published: this.hasPublication(d) || status === 'ready',
          message,
          chunking,
          rebuild: undefined,
          generation: (await this.chunks.count(generation)) ? generation : undefined,
          indexKey: vectorReady ? key : undefined,
        })
      }
      if (changed) this.wake = true
    })

    // Queue cancellation and first publication take the queue lock in the same
    // order as removal. A cancelled upload cannot become visible during a DB write.
    if (checkImport && this.importQueue) await this.importQueue.writer.run(publish)
    else await publish()
    if (failure && checkImport) throw failure instanceof RagError ? failure : new RagError(503, message)
  }
  async collect() {
    const isCurrent = (doc, v) =>
      (v.libraryId && doc && doc.libraryId !== v.libraryId) ||
      this.repo.libraries.get(doc?.libraryId ?? v.libraryId)?.deleting ||
      doc &&
      doc.retiredAt === undefined &&
      doc.status !== 'deleting' &&
      v.key === indexKey(this.repo.settings.get()) &&
      (v.generation === generationOf(doc) || v.generation === doc.rebuild?.generation)
    for (const [record, v] of this.repo.vectors.entries()) {
      if (this.signal.aborted) return
      if (isCurrent(this.repo.docs.get(v.docId), v)) continue
      try {
        await this.writer.run(async () => {
          const current = this.repo.settings.get(),
            doc = this.repo.docs.get(v.docId)
          if (!this.repo.vectors.get(record) || isCurrent(doc, v)) return
          const section =
            sameVectorDestination(v.store, current.store)
              ? { ...v.store, secret: current.store.secret }
              : v.store
          await withVectors(this.engines, section, await this.config.key(section), (store) =>
            store.remove(current.namespace, v.key, v.generation, v.dimension),
          )
          if (doc?.indexKey === v.key && generationOf(doc) === v.generation)
            await this.repo.docs.put(doc.id, { ...doc, indexKey: undefined })
          await this.repo.vectors.delete(record)
          await this.config.releaseKey(v.store.secret)
        })
      } catch {
        /* Detached stores remain in the cleanup ledger until reachable again. */
      }
    }
    await this.writer.run(async () => {
      const live = new Set()
      const deletingLibraries = new Set(rows(this.repo.libraries).filter(lib => lib.deleting).map(lib => lib.id))
      for (const [, v] of this.repo.vectors.entries()) {
        if (deletingLibraries.has(v.libraryId ?? this.repo.docs.get(v.docId)?.libraryId)) live.add(v.generation)
      }
      for (const doc of rows(this.repo.docs)) {
        if (doc.retiredAt !== undefined && !deletingLibraries.has(doc.libraryId)) continue
        live.add(generationOf(doc))
        if (doc.rebuild) live.add(doc.rebuild.generation)
      }
      await this.chunks.prune(live, deletingLibraries)
      await this.repo.metadata?.pruneSuperseded()
      for (const [account, ids] of this.repo.excluded.entries()) {
        const existing = ids.filter((id) => this.repo.libraries.get(id))
        if (existing.length !== ids.length) await this.repo.excluded.put(account, existing)
      }
    })
  }
  async close() {
    this.lifetime.abort()
    await Promise.allSettled([this.worker, this.maintenance, ...this.deletions.values(), ...Array.from(this.indexTasks, t => t.work)])
    await this.writer.tail
    await this.vectorAccess.close()
  }
  searchScope(user, libraryId, excluded, libraryAllowed) {
    if (this.repo.metadata)
      return this.chunks.searchScope(this.repo.metadata, user.id, libraryId, excluded, !!this.files.adopt, this.files.storage)

    const libraries = new Set(rows(this.repo.libraries)
      .filter((library) => libraryAllowed(library, excluded)).map((library) => library.id))
    const docs = rows(this.repo.docs).filter((doc) =>
      libraries.has(doc.libraryId) && this.published(doc) && canRead(doc, user.id))
    const byGeneration = new Map(docs.map((doc) => [generationOf(doc), doc.id]))
    const readable = [...byGeneration.keys()]
    return {
      hasChunks: () => this.chunks.hasAny(readable),
      searchText: (query, limit) => this.chunks.search(readable, query, limit),
      vectorGenerations: (key) => docs.filter((doc) => doc.indexKey === key).map(generationOf),
      hitDocuments: () => byGeneration,
    }
  }
  async search(user, input, check, signal, openedLibraryId) {
    const query = string(input.query, 1000, '检索内容')
    const libraryId = openedLibraryId || input.libraryId
    check()
    signal.throwIfAborted()
    if (libraryId) this.library(user, libraryId)
    const libraryAllowed = (library, excluded) =>
      canRead(library, user.id) && !library.deleting && !library.closing && (!libraryId || library.id === libraryId) &&
      (openedLibraryId || !excluded.has(library.id))
    const excluded = () => new Set(this.repo.excluded.get(user.id) || [])
    const scope = this.searchScope(user, libraryId, openedLibraryId ? new Set() : excluded(), libraryAllowed)
    if (!(await scope.hasChunks())) return { results: [] }
    const cfg = this.repo.settings.get(),
      options = cfg.retrieval,
      key = indexKey(cfg)
    const rankings = []
    if (options.mode !== 'vector')
      rankings.push(await scope.searchText(query, options.textCandidates))
    let notice = ''
    if (options.mode !== 'text') {
      const generations = cfg.model.dimension ? await scope.vectorGenerations(key) : []
      if (generations.length) {
        try {
          const [vector] = await embed(cfg.model, await this.config.key(cfg.model), [query], signal, true)
          rankings.push(
            await this.vectorAccess.use(cfg.store, await this.config.key(cfg.store), (v) =>
              v.search(cfg.namespace, key, generations, vector, options.vectorCandidates),
            ),
          )
        } catch (e) {
          if (options.mode === 'vector') throw e
          notice = '向量检索暂不可用，本次使用全文检索'
        }
      } else {
        requireValue(options.mode !== 'vector', 409, '当前范围的向量索引尚未就绪')
        notice = '向量索引尚未就绪，本次使用全文检索'
      }
    }
    check()
    signal.throwIfAborted()
    const mixed = rankings.length === 2
    let scoreKind = mixed ? '排序分' : options.mode === 'vector' ? '向量分' : '全文分'
    const poolSize = cfg.rerank?.model
      ? Math.max(
          options.mode === 'text' ? 0 : options.vectorCandidates,
          options.mode === 'vector' ? 0 : options.textCandidates,
        )
      : options.limit
    const weights =
      options.fusion === 'weighted-rrf'
        ? [1 - options.vectorWeight / 100, options.vectorWeight / 100]
        : undefined
    let order = mixed ? fuse(rankings, poolSize, weights) : rankings[0].slice(0, poolSize)
    const hitDocuments = (ranking) => scope.hitDocuments(ranking.map((hit) => hit.key))
    const authorizedHits = (ranking, byGeneration) => {
      check()
      signal.throwIfAborted()
      const excludedNow = excluded()
      const documents = new Map()
      for (const { key } of ranking) {
        const generation = key.slice(0, key.lastIndexOf('/'))
        const doc = this.repo.docs.get(byGeneration.get(generation))
        if (this.published(doc) && canRead(doc, user.id) && generationOf(doc) === generation &&
            libraryAllowed(this.repo.libraries.get(doc.libraryId), excludedNow)) documents.set(key, doc)
      }
      return documents
    }
    const beforeRead = authorizedHits(order, await hitDocuments(order))
    order = order.filter((hit) => beforeRead.has(hit.key))
    const hits = await this.chunks.hydrate([...beforeRead.keys()])
    if (cfg.rerank?.model && order.length) {
      try {
        const secret = await this.config.key(cfg.rerank)
        // Resolve ordinals locally. Only freshly authorized text is sent to the ranker.
        const beforeRerank = authorizedHits(order, await hitDocuments(order))
        const eligible = order.filter(({ key }) => hits.has(key) && beforeRerank.has(key))
        if (!eligible.length) return { results: [], notice }
        const ranked = await rerank(
          cfg.rerank,
          secret,
          query,
          eligible.map(({ key }) => hits.get(key).text),
          options.limit,
          signal,
        )
        order = ranked.map(({ index, score }) => ({ key: eligible[index].key, score }))
        scoreKind = '重排分'
      } catch (e) {
        check()
        signal.throwIfAborted()
        notice = [notice, '重排暂不可用，已按检索得分返回'].filter(Boolean).join('。')
      }
    }
    const shortlist = order.slice(0, options.limit)
    const beforeReturn = authorizedHits(shortlist, await hitDocuments(shortlist))
    const results = []
    for (const { key: hitKey, score } of shortlist) {
      const hit = hits.get(hitKey),
        doc = hit && beforeReturn.get(hitKey)
      if (!doc || !Number.isFinite(score)) continue
      const lib = this.library(user, doc.libraryId)
      results.push({
        id: doc.id,
        name: doc.name,
        library: lib.name,
        author: doc.author,
        ...hit,
        score,
        scoreKind,
        path: fileReference(doc),
      })
    }
    return { results, notice }
  }
}
