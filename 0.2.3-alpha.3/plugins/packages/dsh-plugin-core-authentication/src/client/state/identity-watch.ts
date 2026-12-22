/** The authenticated native socket closes on session revocation. Other carriers use the HTTP watch. */
export function watchIdentity(path: string, invalidate: () => void, onError: () => void): () => void {
  let stream: EventSource | undefined
  const sync = (): void => {
    const carrier = (globalThis as typeof globalThis & { DSH_ACCOUNT_EVENTS_V1?: { connected: boolean } }).DSH_ACCOUNT_EVENTS_V1
    if (carrier?.connected) {
      stream?.close()
      stream = undefined
    } else if (!stream && typeof EventSource !== 'undefined') {
      const source = stream = new EventSource(path)
      source.addEventListener('identity-changed', () => { if (stream === source) invalidate() })
      source.onerror = () => { if (stream === source) onError() }
    }
  }
  window.addEventListener('dsh:account-transport-changed', sync)
  sync()
  return () => {
    window.removeEventListener('dsh:account-transport-changed', sync)
    stream?.close()
    stream = undefined
  }
}
