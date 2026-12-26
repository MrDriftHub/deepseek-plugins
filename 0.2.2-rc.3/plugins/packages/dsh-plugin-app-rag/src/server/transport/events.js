import { newId, now } from '../contracts/state.js'

export { characters } from '../documents/chunk-stats.js'

// Only operation metadata belongs here. Never forward input, errors, results,
// storage addresses, or caller identity to the Host event bus.
export async function observe(service, operation, source, signal, run, enrich) {
  const requestId = newId()
  const start = performance.now()
  const metrics = {}
  try {
    return await run(metrics, requestId)
  } catch (error) {
    metrics.status = signal?.aborted || error?.name === 'AbortError' ? 'cancelled' : 'failed'
    throw error
  } finally {
    const status = signal?.aborted ? 'cancelled' : metrics.status ?? 'success'
    if (service.publish) {
      const event = {
        ...metrics, version: 1, requestId, source, status, timestamp: now(),
        durationMs: Math.round((performance.now() - start) * 100) / 100,
      }
      // Run observers outside the request, queue lock and DB transaction.
      // Cordis parallel isolates a rejected listener from its siblings.
      setImmediate(async () => {
        if (enrich && status === 'success') {
          try {
            await enrich(event)
          } catch {
            // Optional statistics must not suppress a completed request.
          }
        }
        try {
          await service.publish('rag/' + operation + '-finished', event)
        } catch {
          // Monitoring is best effort. A listener cannot change the caller's outcome.
        }
      })
    }
  }
}
