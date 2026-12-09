/** Browser requests to the authenticated, same-origin skill store. */
import { MARKET_PATH, object, skillId, type MarketAccess, type MarketInstall, type MarketListing, type MarketPublish, type MarketSkill, type PersonalSkill, type PersonalSkillListing } from '../contract.ts'
import type { MarketKey } from './locales.ts'

class RequestError extends Error {
  constructor(readonly status: number, readonly code?: string) { super(code) }
}

async function request(path: string, signal: AbortSignal, body?: MarketInstall | MarketPublish | { id: string; enabled?: boolean }): Promise<unknown> {
  const response = await fetch(MARKET_PATH + path, {
    credentials: 'same-origin', signal,
    ...(body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
  })
  const value: unknown = await response.json().catch(() => undefined)
  if (response.ok) return value
  const code = object(value) && object(value.error) && typeof value.error.code === 'string' ? value.error.code : undefined
  throw new RequestError(response.status, code)
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isSkill(value: unknown): value is MarketSkill {
  return object(value) && typeof value.id === 'string' && typeof value.name === 'string'
    && typeof value.description === 'string' && typeof value.hasIcon === 'boolean'
    && isCount(value.downloads) && isCount(value.uses)
    && (value.canDelete === undefined || typeof value.canDelete === 'boolean')
}

function isAccess(value: unknown): value is MarketAccess {
  return object(value) && value.ready === true
    && typeof value.canBrowse === 'boolean' && typeof value.canInstall === 'boolean' && typeof value.canPublish === 'boolean'
}

function isPersonalSkill(value: unknown): value is PersonalSkill {
  return object(value) && skillId(value.id) && skillId(value.skillId) && typeof value.name === 'string'
    && typeof value.description === 'string' && typeof value.hasIcon === 'boolean'
    && typeof value.enabled === 'boolean' && isCount(value.uses)
    && (value.fileCount === undefined || isCount(value.fileCount))
    && (value.bytes === undefined || isCount(value.bytes))
    && (value.installedAt === undefined || isCount(value.installedAt))
}

/**
 * Load the catalog and installation permissions for the current identity.
 * @param signal Cancellation for the active view.
 * @returns Validated listing fields and the trusted access projection.
 */
export async function fetchMarket(signal: AbortSignal): Promise<MarketListing> {
  const value = await request('', signal)
  if (!object(value) || !Array.isArray(value.items) || !value.items.every(isSkill) || !isAccess(value.access)) throw new RequestError(502)
  return {
    items: value.items,
    access: {
      ready: true, canBrowse: value.access.canBrowse, canInstall: value.access.canInstall, canPublish: value.access.canPublish,
    },
  }
}

/** Fetch the original SKILL.md of a published skill. */
export async function fetchSkillPreview(id: string, signal: AbortSignal): Promise<string> {
  const value = await request(`/preview/${encodeURIComponent(id)}`, signal)
  if (!object(value) || typeof value.markdown !== 'string') throw new RequestError(502)
  return value.markdown
}

export async function removePublicSkill(id: string, signal: AbortSignal): Promise<void> {
  const value = await request('/remove', signal, { id })
  if (!object(value) || value.ok !== true) throw new RequestError(502)
}

/**
 * Publish a package for browsing.
 * @param input Selected package and any custom icon.
 * @param signal Cancellation for the active view.
 */
export async function publishSkill(input: MarketPublish, signal: AbortSignal): Promise<void> {
  const value = await request('/publish', signal, input)
  if (!isSkill(value)) throw new RequestError(502)
}

/**
 * Install a published skill for the signed-in account.
 * @param id Published skill identifier.
 * @param signal Cancellation for the active view.
 */
export async function installSkill(id: string, signal: AbortSignal): Promise<void> {
  const value = await request('/install', signal, { skillId: id, scope: 'personal' })
  if (!object(value) || value.ok !== true) throw new RequestError(502)
}

export async function fetchPersonalSkills(signal: AbortSignal): Promise<PersonalSkillListing> {
  const value = await request('/personal', signal)
  if (!object(value) || !Array.isArray(value.items) || !value.items.every(isPersonalSkill)) throw new RequestError(502)
  return { items: value.items }
}

export async function fetchPersonalPreview(id: string, signal: AbortSignal): Promise<string> {
  const value = await request(`/personal/preview/${encodeURIComponent(id)}`, signal)
  if (!object(value) || typeof value.markdown !== 'string') throw new RequestError(502)
  return value.markdown
}

export async function setPersonalSkillEnabled(id: string, enabled: boolean, signal: AbortSignal): Promise<void> {
  const value = await request('/personal/enable', signal, { id, enabled })
  if (!object(value) || value.ok !== true) throw new RequestError(502)
}

export async function uninstallPersonalSkill(id: string, signal: AbortSignal): Promise<void> {
  const value = await request('/personal/uninstall', signal, { id })
  if (!object(value) || value.ok !== true) throw new RequestError(502)
}

/**
 * Convert a server failure to a stable locale key.
 * @param error The request failure.
 * @param fallback Message for network errors and unrecognized failures.
 * @returns A user-facing message key without server internals.
 */
export function failureKey(error: unknown, fallback: MarketKey): MarketKey {
  if (!(error instanceof RequestError)) return fallback
  if (error.status === 401) return 'expired'
  if (error.status === 403) return 'forbidden'
  if (error.status === 503) return 'unavailable'
  if (error.status === 413) return 'packageSize'
  switch (error.code) {
    case 'MARKET_UNAVAILABLE': return 'unavailable'
    case 'FORBIDDEN': return 'forbidden'
    case 'INSTALL_CONFLICT': return 'conflict'
    case 'INSTALLATION_CONFLICT': return 'installationConflict'
    case 'PUBLICATION_REMOVED': return 'removedRelease'
    case 'INVALID_ICON': return 'invalidIcon'
    case 'INVALID_ZIP': case 'INVALID_ZIP_PATH': case 'MISSING_SKILL': case 'INVALID_UPLOAD': return 'invalidZip'
    case 'INVALID_SKILL': return fallback === 'publishFailed' ? 'invalidZip' : 'missing'
    case 'NOT_FOUND': return 'missing'
    default: return fallback
  }
}
