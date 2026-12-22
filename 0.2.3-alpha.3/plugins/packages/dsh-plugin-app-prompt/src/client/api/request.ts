import { promptBase as BASE } from '../../contracts/api'

/** A request failure carrying the Host's stable code and diagnostic. */
export class EnhanceRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'EnhanceRequestError'
  }
}

/** Choose localized public feedback without relaying the Host's diagnostics. */
export function requestFailureKey(reason: unknown, fallback: string): string {
  if (!(reason instanceof EnhanceRequestError)) return fallback
  switch (reason.code) {
    case 'authentication_required': return 'error.authenticationRequired'
    case 'forbidden': return 'error.forbidden'
    case 'no_model': return 'error.noModel'
    case 'text_too_long': return 'error.textTooLong'
    case 'rate_limited': return 'error.rateLimited'
    case 'settings_read_only': return 'settings.readOnly'
    default: return fallback
  }
}

/**
 * One JSON exchange with a Host endpoint.
 * @param path - endpoint below {@link BASE}.
 * @param init - fetch options, including the abort signal.
 * @returns the decoded response object.
 * @throws {EnhanceRequestError} for a network, HTTP, or envelope failure.
 */
export async function exchange(path: string, init: RequestInit): Promise<Record<string, unknown>> {
  const signal = init.signal ?? undefined
  const response = await fetch(`${BASE}${path}`, {cache: 'no-store', credentials: 'same-origin', redirect: 'error', ...init}).catch((error: unknown) => {
    if (signal?.aborted === true) throw error
    throw new EnhanceRequestError('network_error', '无法连接优化服务', 0)
  })
  let value: unknown
  try {
    value = await response.json()
  } catch {
    throw new EnhanceRequestError('bad_response', '优化服务返回了无法解析的内容', response.status)
  }
  const body = value as Record<string, unknown> | null
  if (!response.ok || body === null || body.ok !== true) {
    const code = typeof body?.code === 'string' ? body.code : 'http_error'
    const message = typeof body?.error === 'string' && body.error !== '' ? body.error : `HTTP ${response.status}`
    throw new EnhanceRequestError(code, message, response.status)
  }
  return body
}


export function jsonChange(method: 'POST' | 'PUT', body: object, signal: AbortSignal): RequestInit {
  return { method, signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
}
