/** Stable failure outcomes shared by PostgreSQL providers and their callers. */
export type PostgresRecoveryCode = 'DATABASE_UNAVAILABLE' | 'WRITE_OUTCOME_UNKNOWN' | 'SESSION_REOPEN_REQUIRED'

export class PostgresRecoveryError extends Error {
  constructor(readonly code: PostgresRecoveryCode, options?: ErrorOptions) {
    super(code, options)
    this.name = 'PostgresRecoveryError'
  }
}

const disconnectCodes = new Set([
  '08000', '08001', '08003', '08004', '08006', '08007', '08P01',
  '57P01', '57P02', '57P03', '57P05',
  'ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'EPIPE', 'ETIMEDOUT',
  'ENETDOWN', 'ENETRESET', 'ENETUNREACH', 'EHOSTDOWN', 'EHOSTUNREACH', 'EAI_AGAIN',
])
// pg emits plain Errors when a socket closes, including on some connection timeouts.
const driverDisconnects = new Set([
  'Connection terminated',
  'Connection terminated unexpectedly',
  'Connection terminated due to connection timeout',
  'Client has encountered a connection error and is not queryable',
  'Client was closed and is not queryable',
  'timeout exceeded when trying to connect',
  'timeout expired',
  'Query read timeout',
])

export function postgresRecoveryCode(error: unknown): PostgresRecoveryCode | undefined {
  if (!(error instanceof Error) || error.name !== 'PostgresRecoveryError' || !('code' in error)) return
  const code = error.code
  if (code === 'DATABASE_UNAVAILABLE' || code === 'WRITE_OUTCOME_UNKNOWN' || code === 'SESSION_REOPEN_REQUIRED') return code
}

export function isPostgresDisconnect(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (postgresRecoveryCode(error) === 'DATABASE_UNAVAILABLE') return true
  if (error instanceof AggregateError) return error.errors.length > 0 && error.errors.every(isPostgresDisconnect)
  if ('code' in error && typeof error.code === 'string') return disconnectCodes.has(error.code)
  return driverDisconnects.has(error.message)
}

/** Retry only complete read-only work; acquisition and release belong to the caller. */
export async function retryPostgresRead<T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted()
  try { return await read() }
  catch (error) {
    signal?.throwIfAborted()
    if (!isPostgresDisconnect(error)) throw error
  }
  try { return await read() }
  catch (error) {
    signal?.throwIfAborted()
    if (!isPostgresDisconnect(error)) throw error
    throw new PostgresRecoveryError('DATABASE_UNAVAILABLE', { cause: error })
  }
}

/** Mark an ambiguous result after dispatch. A write is invoked exactly once. */
export async function runPostgresWrite<T>(write: () => Promise<T>): Promise<T> {
  try { return await write() }
  catch (error) {
    if (!isPostgresDisconnect(error) || postgresRecoveryCode(error)) throw error
    throw new PostgresRecoveryError('WRITE_OUTCOME_UNKNOWN', { cause: error })
  }
}
