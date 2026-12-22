import { createHash } from 'node:crypto'
import { MarketError, MAX_ICON_BYTES, MAX_PACKAGE_BYTES, object, skillId } from '../../contracts/market.js'
import { relativeSkillDirectory } from '../workspace/skill-paths.js'
import type { BlobDescriptor, PackageRecord, InstallationFile, InstallationInput, InstallationRecord,
  PublicationActor, SkillBindings } from '../../contracts/persistence.js'

const SHA256 = /^[a-f0-9]{64}$/
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const ICON_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

export function digest(input: Uint8Array | string): string {
  return createHash('sha256').update(input).digest('hex')
}

export function blobDescriptor(bytes: Uint8Array): BlobDescriptor {
  return { size: bytes.byteLength, sha256: digest(bytes) }
}

function boundedText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && Buffer.byteLength(value) <= limit && !value.includes('\0')
}

function validName(value: unknown): value is string {
  return boundedText(value, 128) && SKILL_NAME.test(value)
}

function validFilename(value: unknown): value is string {
  return boundedText(value, 256) && !/[\\/\r\n]/.test(value) && /\.zip$/i.test(value)
}

function isBlob(value: unknown, maximum: number): value is BlobDescriptor & Record<string, unknown> {
  return object(value) && typeof value.size === 'number' && Number.isSafeInteger(value.size)
    && value.size > 0 && value.size <= maximum && typeof value.sha256 === 'string' && SHA256.test(value.sha256)
}

export function isPackage(value: unknown): value is PackageRecord {
  if (!object(value) || !skillId(value.id) || !skillId(value.publisherId) || !validName(value.name)
    || !boundedText(value.description, 16 * 1024) || !validFilename(value.filename)
    || !timestamp(value.createdAt) || (value.removedAt !== undefined && !timestamp(value.removedAt))
    || !isBlob(value.archive, MAX_PACKAGE_BYTES)) return false
  return value.icon === undefined || (isBlob(value.icon, MAX_ICON_BYTES) && typeof value.icon.type === 'string' && ICON_TYPES.has(value.icon.type))
}

export function isStoredInstallation(value: unknown): value is InstallationRecord {
  if (!object(value) || !skillId(value.id) || !skillId(value.skillId) || !skillId(value.userId)
    || !validName(value.name) || !boundedText(value.description, 16 * 1024)
    || (value.whenToUse !== undefined && !boundedText(value.whenToUse, 16 * 1024))
    || !object(value.invocation) || typeof value.invocation.modelInvocable !== 'boolean' || typeof value.invocation.userInvocable !== 'boolean'
    || typeof value.contentDigest !== 'string' || !SHA256.test(value.contentDigest)
    || !timestamp(value.createdAt) || (value.status !== 'pending' && value.status !== 'installed' && value.status !== 'removed')
    || (value.enabled !== undefined && typeof value.enabled !== 'boolean')
    || (value.installedAt !== undefined && !timestamp(value.installedAt))
    || (value.files !== undefined && !validFiles(value.files))) return false
  if (value.scope === 'project') return boundedText(value.projectId, 256) && boundedText(value.workspaceId, 256)
    && (value.directory === '' || boundedText(value.directory, 2048))
  return value.scope === 'personal'
    && value.projectId === undefined && value.workspaceId === undefined && value.directory === undefined
}

function validFiles(value: unknown): value is InstallationFile[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 256) return false
  const names = new Set<string>()
  let bytes = 0
  for (const file of value) {
    if (!object(file) || typeof file.path !== 'string' || file.path.length > 360
      || file.path.split('/').some(part => !part || part === '.' || part === '..' || /[\\\x00-\x1f]/u.test(part))
      || typeof file.size !== 'number' || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > 24 * 1024 * 1024
      || names.has(file.path)) return false
    names.add(file.path)
    bytes += file.size
    if (bytes > 24 * 1024 * 1024) return false
  }
  return names.has('SKILL.md')
}

function timestamp(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function installTarget(input: InstallationInput): string {
  switch (input.scope) {
    case 'project': return JSON.stringify([input.scope, input.userId, input.workspaceId, input.directory, input.name])
    case 'personal': return JSON.stringify([input.scope, input.userId, input.name])
  }
}

export function publicationKey(row: Pick<PackageRecord, 'publisherId' | 'name' | 'archive' | 'icon'>): string {
  return JSON.stringify([row.publisherId, row.name, row.archive.sha256, row.icon?.sha256, row.icon?.type])
}

export function canRemovePublication(row: Pick<PackageRecord, 'publisherId'>, actor: PublicationActor): boolean {
  return actor.canPublish && (actor.admin || actor.accountId === row.publisherId)
}

/** Stable UUIDv8 identity for an immutable release or a single installation destination. */
export function catalogId(table: 'packages' | 'installs', key: string): string {
  const hex = digest(JSON.stringify([table, key]))
  const variant = ((Number.parseInt(hex[16]!, 16) & 3) | 8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}


export const bindings: SkillBindings = {
  error: (code, status) => new MarketError(code, status),
  digest, publicationKey, canRemovePublication, installTarget, relativeSkillDirectory,
  createRelease(input) {
    if (input.zip.byteLength > MAX_PACKAGE_BYTES || (input.icon && input.icon.bytes.byteLength > MAX_ICON_BYTES)) {
      throw new MarketError('PACKAGE_TOO_LARGE', 413)
    }
    const zip = input.zip
    const icon = input.icon
    const release = {
      name: input.name,
      description: input.description,
      publisherId: input.publisherId,
      filename: input.filename,
      createdAt: Date.now(),
      archive: blobDescriptor(zip),
      ...(icon ? { icon: { ...blobDescriptor(icon.bytes), type: icon.type } } : {}),
    }
    const key = publicationKey(release)
    const row = { ...release, id: catalogId('packages', key) }
    if (!isPackage(row)) throw new MarketError('INVALID_PACKAGE')
    return row
  },
  createInstallation(input) {
    if (input.scope !== 'personal' && input.scope !== 'project')
      throw new MarketError('INVALID_INSTALLATION')
    const key = installTarget(input)
    const row: InstallationRecord = {
      ...input,
      id: catalogId('installs', JSON.stringify([key, input.skillId])),
      createdAt: Date.now(),
      enabled: false,
      status: 'pending',
    }
    if (!isStoredInstallation(row)) throw new MarketError('INVALID_INSTALLATION')
    return row
  },
  checkInstallation(input, existing) {
    if (existing.skillId !== input.skillId || existing.contentDigest !== input.contentDigest)
      throw new MarketError('INSTALL_CONFLICT', 409)
  },
}
