import { once } from 'node:events'
import koffi from 'koffi'
import { fileName, RagError, requireValue } from '../contracts/state.js'
import { ARCHIVE_ENTRY_LIMIT, ARCHIVE_EXPANDED_LIMIT, DOCUMENT_LIMIT, MiB, unsupportedFormat, uploadKind } from './formats.js'

const OK = 0
const EOF = 1
const WARN = -20
const REGULAR = 0o100000
const DIRECTORY = 0o040000
const invalidArchive = '压缩包损坏、加密或格式不受支持'

function loadReader() {
  const linux = process.platform === 'linux'
  const mac = process.platform === 'darwin'
  requireValue(linux || mac, 503, '当前服务未安装压缩包解压组件')
  try {
    const libc = koffi.load(linux ? 'libc.so.6' : '/usr/lib/libSystem.B.dylib')
    const locale = libc.func('str setlocale(int category, str locale)')
    locale(linux ? 6 : 0, linux ? 'C.UTF-8' : 'en_US.UTF-8')
    // A native decoder crash or excessive allocation only affects this child.
    if (linux) {
      const Limit = koffi.struct({ current: 'uint64_t', maximum: 'uint64_t' })
      const setLimit = libc.func('setrlimit', 'int', ['int', koffi.pointer(Limit)])
      requireValue(setLimit(2, { current: 512 * MiB, maximum: 512 * MiB }) === 0, 503, '解压进程资源限制不可用')
      requireValue(setLimit(0, { current: 25, maximum: 30 }) === 0, 503, '解压进程资源限制不可用')
    }
    return koffi.load(linux ? 'libarchive.so.13' : '/usr/lib/libarchive.2.dylib')
  } catch (e) {
    if (e instanceof RagError) throw e
    throw new RagError(503, '当前服务未安装压缩包解压组件')
  }
}

function formatOf(name) {
  if (name.endsWith('.zip')) return ['zip']
  if (name.endsWith('.rar')) return ['rar', 'rar5']
  if (name.endsWith('.7z')) return ['7zip']
  return ['tar']
}

function compressionOf(name) {
  if (/\.(?:gz|tgz)$/.test(name)) return 'gzip'
  if (/\.(?:bz2|tbz2)$/.test(name)) return 'bzip2'
  if (/\.(?:xz|txz)$/.test(name)) return 'xz'
  if (/\.(?:zst|tzst)$/.test(name)) return 'zstd'
}

function inspectName(path, ordinal) {
  const normalized = path?.replace(/\\/g, '/')
  const parts = normalized?.split('/').filter((part) => part && part !== '.') || []
  const name = parts.at(-1)
  if (parts.includes('__MACOSX') || name?.startsWith('._') || name === '.DS_Store') return
  const label = (name || `包内文件 ${ordinal + 1}`).replace(/[\u0000-\u001f\u007f]/gu, ' ').slice(0, 180)
  if (!name || normalized.length > 1000 || normalized.startsWith('/') ||
      /^[a-z]:/i.test(normalized) || parts.includes('..') || /[\u0000-\u001f\u007f]/u.test(normalized))
    return { name: label, reason: '包内文件路径无效' }
  if (uploadKind(name) !== 'document') return { name: label, reason: unsupportedFormat(name) }
  try {
    return { name: fileName(name) }
  } catch {
    return { name: label, reason: '包内文件名无效' }
  }
}

async function extract({ path, name, settled }) {
  const lib = loadReader()
  const open = lib.func('int archive_read_open_filename(void *archive, str path, size_t blockSize)')
  const next = lib.func('int archive_read_next_header(void *archive, _Out_ void **entry)')
  const read = lib.func('intptr_t archive_read_data(void *archive, void *buffer, size_t length)')
  const sizeOf = lib.func('int64_t archive_entry_size(void *entry)')
  const pathOf = lib.func('str archive_entry_pathname_utf8(void *entry)')
  const typeOf = lib.func('uint32_t archive_entry_filetype(void *entry)')
  const hardlink = lib.func('str archive_entry_hardlink_utf8(void *entry)')
  const encrypted = lib.func('int archive_entry_is_encrypted(void *entry)')
  const free = lib.func('int archive_read_free(void *archive)')
  const archive = lib.func('void *archive_read_new()')()
  requireValue(archive, 503, '解压进程无法初始化')
  try {
    const lower = name.toLowerCase()
    for (const format of formatOf(lower)) {
      const enable = lib.func('archive_read_support_format_' + format, 'int', ['void *'])
      requireValue(enable(archive) === OK, 503, '当前服务不支持该压缩包格式')
    }
    const filter = compressionOf(lower)
    if (filter) {
      const enable = lib.func('archive_read_support_filter_' + filter, 'int', ['void *'])
      requireValue(enable(archive) === OK, 503, '当前服务不支持该压缩方式')
    }
    requireValue(open(archive, path, 64 * 1024) === OK, 422, invalidArchive)
    const skip = new Set(settled)
    const header = [null]
    const block = Buffer.alloc(64 * 1024)
    let ordinal = 0, expanded = 0
    for (;;) {
      const result = next(archive, header)
      if (result === EOF) break
      requireValue((result === OK || result === WARN) && header[0], 422, invalidArchive)
      const index = ordinal++
      requireValue(ordinal <= ARCHIVE_ENTRY_LIMIT, 422, `压缩包最多允许 ${ARCHIVE_ENTRY_LIMIT} 个条目`)
      const entry = header[0]
      const type = typeOf(entry)
      const size = Number(sizeOf(entry))
      requireValue(Number.isSafeInteger(size) && size >= 0, 422, invalidArchive)
      expanded += size
      requireValue(expanded <= ARCHIVE_EXPANDED_LIMIT, 422, '压缩包解压后超过 64 MiB')
      if (type === DIRECTORY || skip.has(index)) continue
      const info = inspectName(pathOf(entry), index)
      if (!info) continue
      if (type !== REGULAR || hardlink(entry)) info.reason = '链接或特殊文件已跳过'
      else if (encrypted(entry)) Object.assign(info, { reason: '文件已加密', failed: true })
      else if (size === 0 || size > DOCUMENT_LIMIT)
        Object.assign(info, { reason: '单份文档须在 1 字节至 8 MiB 之间', failed: true })
      else if (!info.reason) {
        const bytes = Buffer.allocUnsafe(size)
        let offset = 0
        for (;;) {
          const length = Number(read(archive, block, block.length))
          if (length === 0) break
          requireValue(length > 0 && offset + length <= size, 422, '压缩包内文件校验失败')
          block.copy(bytes, offset, 0, length)
          offset += length
        }
        requireValue(offset === size, 422, '压缩包内文件大小与记录不一致')
        info.bytes = bytes
      }
      const resume = once(process, 'message')
      process.send({ entry: { ordinal: index, ...info } })
      await resume
    }
  } finally {
    free(archive)
  }
}

const [args] = await once(process, 'message')
try {
  await extract(args)
  process.send({ done: true })
} catch (error) {
  process.send({
    error: error instanceof RagError ? error.message : invalidArchive,
    status: error instanceof RagError ? error.status : 422,
  })
} finally {
  process.disconnect()
}
