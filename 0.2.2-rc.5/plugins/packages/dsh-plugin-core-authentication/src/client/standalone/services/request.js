import { copy } from '../locales/messages.js'

function request(path, body) { return sendRequest('/auth/' + path, body) }

async function sendRequest(url, body) {
  let response
  try {
    response = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: body === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  } catch (cause) {
    throw new Error(copy.network, { cause })
  }
  const value = await response.json().catch(() => undefined)
  if (!response.ok) {
    const code = typeof value?.error?.code === 'string' ? value.error.code.toUpperCase().replace(/[-/]/g, '_') : ''
    const error = new Error(copy.errors[code] || copy.failure)
    error.status = response.status
    throw error
  }
  return value
}


export { request, sendRequest }
