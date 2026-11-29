/** Only the read of an already-submitted operation may wait through a business restart. */
export class SettingsApiError extends Error {
  constructor(readonly status: number, code: string) { super(code); this.name = 'SettingsApiError' }
}
interface OperationResult { operation?: { id: string; state: string; code?: string } }
export async function waitForConfigurationOperation(
  operationId: string,
  read: (signal: AbortSignal) => Promise<OperationResult>,
  options: { now?: () => number; sleep?: (milliseconds: number) => Promise<void>; timeoutMs?: number } = {},
): Promise<void> {
  const now = options.now ?? Date.now, sleep = options.sleep ?? (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)))
  const timeoutMs = options.timeoutMs ?? 300000
  if (!operationId) throw new Error('CONFIGURATION_OPERATION_INVALID')
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 300000) throw new Error('CONFIGURATION_OPERATION_TIMEOUT')
  const deadline = now() + timeoutMs, controller = new AbortController()
  const expired = () => new Error('CONFIGURATION_OPERATION_TIMEOUT')
  const timer = setTimeout(() => controller.abort(expired()), timeoutMs)
  try {
    for (;;) {
      if (controller.signal.aborted || now() >= deadline) throw expired()
      await sleep(Math.min(500, deadline - now()))
      if (controller.signal.aborted || now() >= deadline) throw expired()
      let result: OperationResult
      try { result = await read(controller.signal) }
      catch (error) {
        if (controller.signal.aborted || now() >= deadline) throw expired()
        if (error instanceof SettingsApiError && error.status === 503) continue
        throw error
      }
      if (controller.signal.aborted || now() >= deadline) throw expired()
      if (result.operation?.id !== operationId) throw new Error('CONFIGURATION_OPERATION_CHANGED')
      if (result.operation?.state === 'running') continue
      if (result.operation?.state !== 'succeeded') throw new Error(result.operation?.code || 'CONFIGURATION_FAILED')
      return
    }
  } finally { clearTimeout(timer) }
}
