import { crc32, inflateRawSync } from 'node:zlib'
import { MAX_PACKAGE_BYTES, MarketError } from '../../contracts/market.js'

export interface ArchiveFile { path: string; bytes: Uint8Array; mode: number }
interface Entry { path: string; size: number; checksum: number; method: number; compressed: Buffer; mode: number }
const MAX_EXPANDED_BYTES = 24 * 1024 * 1024
const MAX_ENTRIES = 256
const MAX_SKILL_BYTES = 256 * 1024
const decoder = new TextDecoder('utf-8', { fatal: true })

/** Check the complete directory before decompressing any entry. */
function readDirectory(zip: Buffer) {
  let end = zip.length - 22
  while (end >= Math.max(0, zip.length - 65557) && (zip.readUInt32LE(end) !== 0x06054b50 || end + 22 + zip.readUInt16LE(end + 20) !== zip.length)) end--
  if (end < 0 || end < zip.length - 65557 || zip.readUInt32LE(end) !== 0x06054b50 || zip.readUInt32LE(end + 4) !== 0) throw new MarketError('INVALID_ZIP')
  const count = zip.readUInt16LE(end + 10), start = zip.readUInt32LE(end + 16)
  if (!count || count > MAX_ENTRIES || count !== zip.readUInt16LE(end + 8) || start + zip.readUInt32LE(end + 12) !== end) throw new MarketError('INVALID_ZIP')
  const entries: Entry[] = []
  const names = new Set<string>()
  let offset = start, total = 0
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || zip.readUInt32LE(offset) !== 0x02014b50) throw new MarketError('INVALID_ZIP')
    const flags = zip.readUInt16LE(offset + 8), method = zip.readUInt16LE(offset + 10), checksum = zip.readUInt32LE(offset + 16)
    const compressed = zip.readUInt32LE(offset + 20), size = zip.readUInt32LE(offset + 24), length = zip.readUInt16LE(offset + 28)
    const next = offset + 46 + length + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32)
    const attr = zip.readUInt32LE(offset + 38) >>> 16, local = zip.readUInt32LE(offset + 42)
    if (next > end || local + 30 > start || zip.readUInt32LE(local) !== 0x04034b50 || zip.readUInt16LE(offset + 34) !== 0
        || flags & ~0x080e || ![0, 8].includes(method) || compressed > start) throw new MarketError('INVALID_ZIP')
    const rawName = zip.subarray(offset + 46, offset + 46 + length)
    const localNameLength = zip.readUInt16LE(local + 26), dataStart = local + 30 + localNameLength + zip.readUInt16LE(local + 28)
    if (!rawName.equals(zip.subarray(local + 30, local + 30 + localNameLength)) || dataStart + compressed > start
        || zip.readUInt16LE(local + 6) !== flags || zip.readUInt16LE(local + 8) !== method) throw new MarketError('INVALID_ZIP')
    const name = decoder.decode(rawName), directory = name.endsWith('/'), path = directory ? name.slice(0, -1) : name
    const parts = path.split('/')
    if (path.length > 360 || parts.length > 16 || parts.some(part => !part || part === '.' || part === '..' || /[\\:\0-\x1f<>"|?*]|[. ]$/.test(part)
        || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) || /^\.(?:git|dsh|agents)$/i.test(part))
        || names.has(path.normalize('NFC').toLowerCase()) || ![0, directory ? 0o040000 : 0o100000].includes(attr & 0o170000)
        || (directory && size !== 0)) throw new MarketError('INVALID_ZIP_PATH')
    names.add(path.normalize('NFC').toLowerCase())
    total += size
    if (total > MAX_EXPANDED_BYTES) throw new MarketError('ZIP_TOO_LARGE', 413)
    if (!directory) entries.push({ path, size, checksum, method, compressed: zip.subarray(dataStart, dataStart + compressed), mode: attr & 0o111 ? 0o755 : 0o644 })
    offset = next
  }
  if (offset !== end) throw new MarketError('INVALID_ZIP')
  return entries
}

function inspectSkill<T>(zip: Uint8Array, read: (entries: Entry[], root: Entry, prefix: string) => T): T {
  if (zip.length > MAX_PACKAGE_BYTES) throw new MarketError('ZIP_TOO_LARGE', 413)
  try {
    const entries = readDirectory(Buffer.from(zip))
    const root = entries.find(entry => entry.path === 'SKILL.md') ?? entries.find(entry => /^[^/]+\/SKILL\.md$/.test(entry.path))
    if (!root) throw new MarketError('MISSING_SKILL')
    const prefix = root.path.slice(0, -'SKILL.md'.length)
    if (entries.some(entry => !entry.path.startsWith(prefix))) throw new MarketError('INVALID_ZIP_PATH')
    const paths = new Set(entries.map(entry => entry.path.normalize('NFC').toLowerCase()))
    for (const entry of entries) {
      const parts = entry.path.normalize('NFC').toLowerCase().split('/')
      for (let index = 1; index < parts.length; index++) if (paths.has(parts.slice(0, index).join('/'))) throw new MarketError('INVALID_ZIP_PATH')
    }
    if (root.size > MAX_SKILL_BYTES) throw new MarketError('SKILL_TOO_LARGE', 413)
    return read(entries, root, prefix)
  } catch (error) {
    if (error instanceof MarketError) throw error
    throw new MarketError('INVALID_ZIP')
  }
}

function decompress(entry: Entry): Uint8Array {
  const bytes = entry.method === 0 ? entry.compressed : inflateRawSync(entry.compressed, { maxOutputLength: Math.max(1, entry.size) })
  if (bytes.length !== entry.size || crc32(bytes) !== entry.checksum) throw new MarketError('INVALID_ZIP')
  return bytes
}

export function unpackSkill(zip: Uint8Array): { files: ArchiveFile[]; document: string } {
  return inspectSkill(zip, (entries, root, prefix) => {
    const documentBytes = decompress(root)
    const files = entries.map(entry => ({
      path: entry.path.slice(prefix.length), bytes: entry === root ? documentBytes : decompress(entry), mode: entry.mode,
    }))
    return { files, document: decoder.decode(documentBytes) }
  })
}

/** Decode the published instructions without decompressing the rest of the package. */
export function readSkillMarkdown(zip: Uint8Array): string {
  return inspectSkill(zip, (_entries, root) => decoder.decode(decompress(root)))
}
