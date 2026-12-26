import { object, type MarketAccess, type MarketListing, type MarketPublish, type MarketSkill } from '../../contracts/market.ts'
import { isCount, request, RequestError } from './request.ts'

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
