import {
  canRead,
  choice,
  indexingPlan,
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
  rows,
  generationOf,
  safeError,
} from '../contracts/state.js'
import { requestFields, scope, settingsData } from '../transport/audit.js'
import { characters, observe } from '../transport/events.js'
import { describeWindow, readingRange, textWindow } from '../documents/text-window.js'
import { webPreviewUrl } from '../preview/links.js'
import { digest, fileReference, referenceId } from '../documents/originals.js'
import { retireAccounts } from '../lifecycle/retirement.js'
import { purgeLibrary } from '../lifecycle/library-deletion.js'
import { indexKey } from '../vectors/embeddings.js'
import { finishPublication, runModelSwitch } from '../vectors/model-switch.js'
import { parseForIndex, previewCleaning } from '../documents/parser.js'
import { buildDocumentIndex, indexDocument } from '../documents/indexing.js'
import { searchDocuments, searchScope } from '../search/search.js'
import { searchable } from '../search/scope.js'
import { DomainChunks } from '../storage/domain-chunks.js'
import { RagSettings, settingsView } from './settings.js'
import { sameVectorDestination, vectorStores, VectorAccess, withVectors } from '../vectors/access.js'

const readableDoc = (doc) =>
  doc && doc.retiredAt === undefined && !['uploading', 'moving', 'deleting', 'archived'].includes(doc.status)

export class KnowledgeBase {
  constructor(
    repo,
    files,
    credentials,
    { engines = vectorStores, parse = parseForIndex, lifecycle, administrator, publish, audit } = {},
  ) {
    Object.assign(this, { repo, files, engines, parse, lifecycle, administrator, publish, audit })
    this.finalizingLibraries = new Set()
    this.config = new RagSettings(repo, credentials, engines, this.finalizingLibraries)
    this.vectorAccess = new VectorAccess(engines)
    this.writer = new WriteQueue()
    if (!repo.chunks.hydrate) this.fallbackChunks = new DomainChunks(repo.chunks)
    this.lifetime = new AbortController()
    this.signal = this.lifetime.signal
    this.worker = null
    this.maintenance = null
    this.deletions = new Map()
    this.deletionErrors = new Map()
    this.indexTasks = new Set()
    this.indexUsers = new Set()
    this.wake = false
  }
  get chunks() { return this.fallbackChunks || this.repo.chunks }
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
  list(user, includeCounts = true) {
    const disabled = new Set(this.repo.excluded.get(user.id) || [])
    const counts = new Map()
    if (includeCounts) {
      for (const doc of rows(this.repo.docs)) {
        if (this.listed(doc, user.id))
          counts.set(doc.libraryId, 1 + (counts.get(doc.libraryId) || 0))
      }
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
        count: includeCounts ? counts.get(lib.id) || 0 : undefined,
        closing: !!lib.closing,
      }))
  }
  docs(user, libId) {
    const lib = this.library(user, libId)
    return this.listedDocuments(user, libId).map(doc => this.documentView(doc, ownerOf(lib) === user.id))
  }
  listedDocuments(user, libId, terms = []) {
    return rows(this.repo.docs)
      .filter((doc) => {
        if (doc.libraryId !== libId || !this.listed(doc, user.id)) return false
        if (!terms.length) return true
        const name = doc.name.toLowerCase()
        return terms.every(term => name.includes(term))
      })
      .sort((a, b) => b.updated.localeCompare(a.updated) || a.id.localeCompare(b.id))
  }
  documentView(doc, owned) {
    return {
      id: doc.id, url: webPreviewUrl(doc.id), name: doc.name, author: doc.author, owned, visibility: doc.visibility, updated: doc.updated,
      status: !this.currentStorage(doc) && readableDoc(doc) ? 'moving' : doc.status,
      rebuilding: !!doc.rebuild, textOnly: doc.status === 'ready' && !doc.indexKey,
      message: owned ? doc.message : undefined,
    }
  }
  async documentPage(user, libId, requestedPage, requestedSize, query = '') {
    const lib = this.library(user, libId)
    requireValue(typeof query === 'string' && query.length <= 1000 && query.isWellFormed() && !query.includes('\0'),
      400, '请检查文件名关键词')
    const terms = [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))]
    const page = Number(requestedPage ?? 1)
    const pageSize = Number(requestedSize ?? 50)
    requireValue(Number.isSafeInteger(page) && page >= 1, 400, '页码无效')
    requireValue(Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 100, 400, '每页条数须为 1 至 100')
    if (this.repo.metadata) {
      const storage = this.files.adopt ? this.files.storage || 'managed' : null
      const result = await this.repo.metadata.documentPage(lib.id, user.id, storage, page, pageSize, terms)
      const owned = ownerOf(this.library(user, lib.id)) === user.id && result.owned
      return { total: result.total, page: result.page, pageSize, documents: result.documents.map(doc => this.documentView(doc, owned)) }
    }
    const visible = this.listedDocuments(user, lib.id, terms)
    const last = Math.max(1, Math.ceil(visible.length / pageSize))
    const current = Math.min(page, last)
    const documents = visible.slice((current - 1) * pageSize, current * pageSize)
      .map(doc => this.documentView(doc, ownerOf(lib) === user.id))
    return { documents, total: visible.length, page: current, pageSize }
  }
  async libraryAction(user, action, input, check, event) {
    return this.writer.run(async () => {
      check()
      const old = action === 'create' ? null : this.library(user, input.id, action !== 'toggle', action === 'delete')
      if (event && old) event.beforeData = requestFields(old)
      if (action === 'toggle') {
        requireValue(typeof input.enabled === 'boolean', 400, '开关状态无效')
        const excluded = new Set(this.repo.excluded.get(user.id) || [])
        if (event) event.beforeData.enabled = !excluded.has(old.id)
        if (input.enabled) excluded.delete(old.id)
        else excluded.add(old.id)
        await this.repo.excluded.put(user.id, [...excluded])
        if (event) event.afterData = { ...event.beforeData, enabled: input.enabled }
        return { id: old.id }
      }
      if (action === 'delete') {
        if (!old.deleting) await this.repo.libraries.put(old.id, { ...old, deleting: true, rebuildJob: undefined })
        if (event) event.afterData = { ...event.beforeData, deleting: true }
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
      if (event) event.afterData = requestFields(lib)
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
        chunking: reservation?.chunking || indexingPlan(this.repo.settings.get()),
        published: false,
        status: 'uploading',
      }
      doc = await this.files.prepare?.(doc, visibility, signal) || doc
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
    doc = await this.files.prepare?.(doc, to, signal) || doc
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
      typeof lifecycle?.state === 'function' && lifecycle.state(ownerOf(doc))?.status === 'active',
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
  async docAction(user, action, input, check, signal, event) {
    choice(action, ['delete', 'retry', 'visibility'], '文档操作')
    await this.writer.run(async () => {
      check()
      let doc = this.document(user, input.id, true)
      if (event) event.beforeData = { ...requestFields(doc), status: doc.status }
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
      await this.repo.docs.put(doc.id, { ...doc, status: 'queued', message: undefined })
    })
    if (event) {
      const doc = this.repo.docs.get(input.id)
      event.afterData = doc ? { ...requestFields(doc), status: doc.status } : null
    }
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
  documentByPath(user, path) {
    const doc = this.document(user, referenceId(path))
    if (fileReference(doc) !== path) missing()
    return doc
  }
  parsedCharacters(doc) {
    if (this.repo.metadata) return this.repo.metadata.parsedCharacters(doc)
    if (typeof doc.parsedText === 'string') return characters(doc.parsedText)
  }
  async previewText(user, doc, check, signal) {
    const text = this.repo.metadata
      ? await this.repo.metadata.readParsedText(doc, undefined, 0, 2_100_000)
      : doc.parsedText
    check()
    signal.throwIfAborted()
    const current = this.document(user, doc.id)
    requireValue(current.digest === doc.digest && current.visibility === doc.visibility &&
      generationOf(current) === generationOf(doc), 409, '文档已变更')
    requireValue(text != null, 409, '文档尚无解析正文，请重新入库')
    return text
  }
  async readReference(user, { path, page, startLine, endLine, offset }, check, signal) {
    const permitted = () => {
      check()
      signal.throwIfAborted()
      const doc = this.documentByPath(user, path)
      if (this.repo.excluded.get(user.id)?.includes(doc.libraryId)) missing()
      return doc
    }
    const doc = permitted()
    const range = readingRange({ startLine, endLine, offset }, this.repo.settings.get().retrieval.readMaxCharacters ?? 6000)
    if (page !== undefined)
      requireValue(
        Number.isSafeInteger(page) && page > 0 && page <= 2147483647 && extension(doc.name) === 'pdf',
        400,
        '请指定有效的 PDF 页码',
      )
    const window = this.repo.metadata
      ? await this.repo.metadata.readWindow(doc, page, range)
      : textWindow(page === undefined || doc.parsedText == null
        ? doc.parsedText : doc.parsedText.split('\f')[page - 1] ?? '', range)
    const current = permitted()
    requireValue(current.digest === doc.digest && generationOf(current) === generationOf(doc), 409, '文档已更新，请重新读取')
    requireValue(window != null, 409, '文档尚无解析正文，请重新入库')
    return {
      path,
      name: current.name,
      library: this.library(user, current.libraryId).name,
      author: current.author,
      ...describeWindow(window, range),
    }
  }
  async settings(tab, body, test, check, signal, event) {
    if (!tab) return settingsView(this.repo.settings.get(), this.engines)
    // A sample uses the submitted draft only and should never hold the catalog writer.
    if (tab === 'cleaning' && test) {
      check()
      const result = await previewCleaning(body.input, body.sample, signal)
      check()
      return result
    }
    const result = await this.writer.run(async () => {
      check()
      if (event && !test) event.beforeData = settingsData(this.repo.settings.get())
      const context = event && scope(this, { id: event.actorId, name: event.actorName }, 'Web', { taskId: body.jobId })
      const saved = await this.config.update(tab, body, test, signal, check, context)
      if (event && !test) event.afterData = settingsData(saved)
      if (!test && tab === 'model' && body.action === 'cancel') this.modelController?.abort()
      if (!test && !saved.modelSwitch && !body.action && (tab === 'model' || tab === 'store')) {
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
      const chunking = indexingPlan(this.repo.settings.get())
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
    const prepared = await this.files.prepare?.(doc, doc.visibility === 'private' ? 'private' : doc.target, this.signal) || doc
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
          if (this.repo.settings.get().publishingModel)
            await this.writer.run(() => finishPublication(this.repo))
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
          if (!this.signal.aborted) await runModelSwitch(this)
          if (!this.signal.aborted && !this.repo.settings.get().publishingModel) await this.collect()
        }
      })
      .catch(() => {})
      .finally(() => {
        this.worker = null
        if (this.wake && !this.signal.aborted) this.kick()
      })
  }
  async index(id, signal = this.signal, checkImport) {
    return indexDocument(this, id, signal, checkImport)
  }
  async buildIndex(id, signal, checkImport) {
    // An independent upload may still need its credential after parsing, even
    // if a concurrent switch publishes before the first embedding batch.
    const config = this.repo.settings.get()
    const release = this.retainIndex(indexKey(config), config.model.secret)
    try { return await buildDocumentIndex(this, id, signal, checkImport) }
    finally { release() }
  }
  // Keep an in-flight operation on its original provider and index. The last
  // user of a retired profile or credential wakes the existing collector.
  retainIndex(key, secret) {
    const use = { key, secret }
    this.indexUsers.add(use)
    return () => {
      this.indexUsers.delete(use)
      if (this.signal.aborted) return
      const current = this.repo.settings.get()
      if ((indexKey(current) !== key || current.model.secret !== secret) &&
          ![...this.indexUsers].some(r => r.key === key && r.secret === secret)) this.kick()
    }
  }
  async collectKeys() {
    const { pendingKeyCleanup, ...config } = this.repo.settings.get()
    if (!pendingKeyCleanup) return
    const pending = []
    for (const secret of pendingKeyCleanup) {
      if ([...this.indexUsers].some(r => r.secret === secret)) pending.push(secret)
      else {
        try { await this.config.releaseKey(secret) }
        catch { pending.push(secret) }
      }
    }
    if (pending.length && pending.length === pendingKeyCleanup.length) return
    await this.repo.settings.set(pending.length ? { ...config, pendingKeyCleanup: pending } : config)
  }
  async collect() {
    if (this.repo.settings.get().publishingModel) return
    if (this.repo.settings.get().pendingKeyCleanup) await this.writer.run(() => this.collectKeys())
    const keep = (key) => {
      const config = this.repo.settings.get()
      return config.publishingModel || key === indexKey(config) || key === config.modelSwitch?.model.profile ||
        [...this.indexUsers].some(r => r.key === key)
    }
    const isCurrent = (doc, v) =>
      (v.libraryId && doc && doc.libraryId !== v.libraryId) ||
      this.repo.libraries.get(doc?.libraryId ?? v.libraryId)?.deleting ||
      doc &&
      doc.retiredAt === undefined &&
      doc.status !== 'deleting' &&
      (keep(v.key) || (doc.status === 'indexing' && doc.pending === v.key)) &&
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
  searchScope(user, libraryIds) {
    return searchScope(this, user, libraryIds)
  }
  async search(user, input, check, signal, openedLibraryId, withContext = false, options = {}) {
    const { source = 'web', detailed = false } = options
    return observe(this, 'search', source, signal, async (metrics, requestId) => {
      metrics.scope = openedLibraryId ? 'library' : input.libraryId !== undefined || input.libraryIds !== undefined ? 'filtered' : 'enabled'
      const context = scope(this, user, source === 'tool' ? 'Tool' : source === 'web' ? 'Web' : 'Evaluation',
        { ...options.details, operation: 'search', resource: requestId })
      if (source === 'tool') context.toolToken = options.toolToken
      const trace = { detailed, metrics, details: {}, tool: source === 'tool', context }
      const output = await searchDocuments(this, user, input, check, signal, openedLibraryId, withContext, trace, options.overrides)
      check()
      signal.throwIfAborted()
      // Recheck access after async ranking. Never expose a revoked library
      // through the scope metadata, including on a zero-hit search.
      const disabled = new Set(openedLibraryId ? [] : this.repo.excluded.get(user.id) || [])
      const libraryIds = trace.scope.libraryIds.filter(id => searchable(this.repo.libraries.get(id), user.id, disabled))
      requireValue(input.libraryIds === undefined || libraryIds.length === trace.scope.libraryIds.length,
        403, '所选知识库已变更')
      if (source === 'tool') {
        // Count only the two body fields actually sent to the model, after ranking and authorization.
        metrics.characters = output.results.reduce((n, hit) =>
          n + characters(hit.text) + (hit.context ? characters(hit.context) : 0), 0)
      }
      if (!options.source || source === 'tool') return output
      const results = output.results.map((hit, i) => ({ ...hit, ...trace.hits[i] }))
      return {
        ...output, requestId, results, scope: { kind: trace.scope.kind, libraryIds },
        ...(detailed ? { details: { ...trace.details, ...structuredClone(metrics) } } : {}),
      }
    })
  }
}
