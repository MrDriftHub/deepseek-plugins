/** Listing for the setup picker, scoped to the endpoint the administrator is editing. */
import { object } from '../../contracts/configuration.js'
import { failure } from '../configuration/types.js'

const MAX_LISTING_BYTES = 4 * 1024 * 1024

export async function readListing(response: Response): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) throw failure('MODEL_LISTING_INVALID')
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > MAX_LISTING_BYTES) throw failure('MODEL_LISTING_INVALID')
      chunks.push(value)
    }
    return JSON.parse(Buffer.concat(chunks, length).toString('utf8'))
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function discoverEndpointModels(
  url: URL, api: string | undefined, key: string, signal: AbortSignal, deepSeek: boolean,
): Promise<{ id: string }[]> {
  const headers = new Headers({ accept: 'application/json' })
  const base = url.href.replace(/\/+$/, '')
  let listing: string
  if (deepSeek && url.origin === 'https://api.deepseek.com') {
    // The public DeepSeek listing is shared by its OpenAI and Messages endpoints.
    listing = url.origin + '/models'
    headers.set('authorization', 'Bearer ' + key)
  } else if (api === 'anthropic-messages') {
    listing = base.replace(/\/v1$/, '') + '/v1/models?limit=1000'
    headers.set('anthropic-version', '2023-06-01')
    headers.set('x-api-key', key)
  } else if (api === 'openai-completions' || api === 'openai-responses') {
    listing = base + '/models'
    headers.set('authorization', 'Bearer ' + key)
  } else throw failure('MODEL_DISCOVERY_UNSUPPORTED')
  let response: Response
  try {
    response = await fetch(listing, { headers, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) })
  } catch {
    throw failure('MODEL_OPERATION_FAILED')
  }
  if (!response.ok) {
    await response.body?.cancel()
    if ([404, 405, 501].includes(response.status)) throw failure('MODEL_DISCOVERY_UNSUPPORTED')
    throw failure('MODEL_OPERATION_FAILED')
  }
  const body = await readListing(response).catch(() => { throw failure('MODEL_LISTING_INVALID') })
  if (!object(body)) throw failure('MODEL_LISTING_INVALID')
  const ids = Array.isArray(body.data)
    ? body.data.flatMap(row => object(row) && typeof row.id === 'string' ? [row.id] : [])
    : object(body.models) ? Object.keys(body.models) : []
  return [...new Set(ids.filter(id => id.trim() && id.length <= 256 && !/[\r\n\0]/.test(id)))].map(id => ({ id }))
}
