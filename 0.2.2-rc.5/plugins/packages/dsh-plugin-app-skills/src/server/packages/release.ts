import { MAX_ICON_BYTES, MAX_PACKAGE_BYTES, MarketError, object } from '../../contracts/market.js'
import { unpackSkill } from './archive.js'
import { parseSkillDocument } from './skill-document.js'

function decode(value: unknown, max: number): Buffer {
  if (typeof value !== 'string' || value.length > Math.ceil(max / 3) * 4 || value.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new MarketError('INVALID_UPLOAD')
  const bytes = Buffer.from(value, 'base64')
  if (!bytes.length || bytes.length > max || bytes.toString('base64') !== value) throw new MarketError('INVALID_UPLOAD')
  return bytes
}

function iconOf(value: unknown) {
  if (value === undefined) return undefined
  if (!object(value)) throw new MarketError('INVALID_ICON')
  const type = value.type
  const bytes = decode(value.bytes, MAX_ICON_BYTES)
  if (type === 'image/png' && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    || type === 'image/jpeg' && bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
    || type === 'image/webp' && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return { type, bytes }
  throw new MarketError('INVALID_ICON')
}

export function parseUpload(input: Record<string, unknown>, publisherId: string) {
  const { filename } = input
  if (typeof filename !== 'string' || !/^[^\/\\\0-\x1f]{1,200}\.zip$/i.test(filename)) throw new MarketError('INVALID_UPLOAD')
  const zip = decode(input.zip, MAX_PACKAGE_BYTES), icon = iconOf(input.icon)
  const { document } = unpackSkill(zip)
  try {
    const { name, description } = parseSkillDocument(document)
    return { name, description, filename, publisherId, zip, icon }
  } catch { throw new MarketError('INVALID_SKILL') }
}

export function unpackInstallArchive(archive: Uint8Array) {
  const bundle = unpackSkill(archive)
  let parsed
  try { parsed = parseSkillDocument(bundle.document) }
  catch { throw new MarketError('INVALID_SKILL') }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(parsed.name) || parsed.name.length > 128) throw new MarketError('INVALID_SKILL')
  return { files: bundle.files, skill: parsed }
}
