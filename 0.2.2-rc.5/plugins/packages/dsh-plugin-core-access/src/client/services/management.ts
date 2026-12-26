export async function execute(input: unknown, signal: AbortSignal) {
  const response = await fetch('/api/user-management', { method: 'POST', signal, credentials: 'same-origin',
    cache: 'no-store', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
  const body = await response.json().catch(() => undefined)
  if (!response.ok || !body) throw new Error(response.status === 401 ? 'expired' : body?.error || 'unavailable')
  return body
}
