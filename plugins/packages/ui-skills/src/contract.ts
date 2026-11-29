export const MARKET_PATH = '/skills-market/v1'
export const MARKET_READINESS_PATH = MARKET_PATH + '/readiness'
export const PERSONAL_SKILLS_PATH = MARKET_PATH + '/personal'
export const MAX_PACKAGE_BYTES = 8 * 1024 * 1024
export const MAX_ICON_BYTES = 256 * 1024

export interface MarketSkill {
  id: string
  name: string
  description: string
  hasIcon: boolean
  downloads: number
  uses: number
  /** Catalog listings carry the current caller's permission for this publication. */
  canDelete?: boolean
}

/**
 * Authorization projection returned with the catalogue. The server derives every
 * value from the trusted host state; the browser uses it only to show or hide
 * entry points and never to authorize an operation.
 */
export interface MarketAccess {
  /** True only when the trusted host state was available for this request. */
  readonly ready: boolean
  /** May view the catalogue, preview packages and install published skills. */
  readonly canBrowse: boolean
  /** May install; additionally requires a ready workspace. */
  readonly canInstall: boolean
  /** May publish skills to the central catalogue. */
  readonly canPublish: boolean
}

export interface MarketListing {
  items: MarketSkill[]
  access: MarketAccess
}

/** The active account's completed installation and its own usage projection. */
export interface PersonalSkill {
  id: string
  skillId: string
  name: string
  description: string
  hasIcon: boolean
  enabled: boolean
  uses: number
  fileCount?: number
  bytes?: number
  installedAt?: number
}

export interface PersonalSkillListing { items: PersonalSkill[] }

export function browseAllowed(access: MarketAccess | undefined): boolean {
  return access?.ready === true && access.canBrowse === true
}

export function publishAllowed(access: MarketAccess | undefined): boolean {
  return access?.ready === true && access.canPublish === true
}

export interface MarketIcon {
  type: 'image/png' | 'image/jpeg' | 'image/webp'
  bytes: string
}

export interface MarketPublish { filename: string; zip: string; icon?: MarketIcon }
export interface MarketInstall { skillId: string; scope: 'personal' }

export class MarketError extends Error {
  constructor(readonly code: string, readonly status = 400) { super(code) }
}

export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function skillId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
}
