import { MARKET_PATH, object, type MarketInstall, type MarketPublish } from '../../contracts/market.ts'
import type { MarketKey } from '../i18n/messages.ts'

export class RequestError extends Error {
  constructor(readonly status: number, readonly code?: string) { super(code) }
}

export async function request(path: string, signal: AbortSignal, body?: MarketInstall | MarketPublish | { id: string; enabled?: boolean }): Promise<unknown> {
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

export function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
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
