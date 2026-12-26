import type { Settings, Snapshot } from '../settings.ts'

type Update = { revision: string; settings: Settings }

export async function requestSettings(signal: AbortSignal, body?: Update): Promise<Snapshot> {
  const res = await fetch('/plugins/memory/v1/settings', {
    signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    ...(body && { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!res.ok) throw res.status
  return res.json()
}
