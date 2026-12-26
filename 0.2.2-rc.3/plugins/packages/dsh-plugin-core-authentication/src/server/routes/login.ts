import type { ServerResponse } from 'node:http'
import { AuthCore } from '../services/account-store.js'
import { type AuthConfig } from '../config/runtime.js'
import { HttpError, fields } from '../http/request.js'

export async function login(config: AuthConfig, core: AuthCore, response: ServerResponse,
  body: Record<string, unknown>, provider: string | undefined, url: URL, origin: URL) {
  let result
  if (provider) {
    if (url.search || url.origin !== origin.origin) throw new HttpError('INVALID_REQUEST', 400)
    const { credential } = fields(body, ['credential'])
    const cancelled = new AbortController()
    const stop = () => cancelled.abort()
    if (response.destroyed) stop()
    response.once('close', stop)
    try {
      const signal = AbortSignal.any([cancelled.signal, AbortSignal.timeout(config.requestTimeoutMs)])
      result = await core.loginWithProvider(provider, credential!, origin.origin, signal)
    } finally { response.off('close', stop) }
  } else {
    const values = fields(body, ['username', 'password'])
    result = await core.login({ username: values.username!, password: values.password! })
  }
  return result
}
