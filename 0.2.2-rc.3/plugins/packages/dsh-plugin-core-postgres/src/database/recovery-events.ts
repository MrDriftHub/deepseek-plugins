import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { ReadRecovery } from './postgres-recovery.js'

type Recorder = { record(input: object): void | Promise<void> }

// Resolve the optional slot at the point of recovery, never at startup.
// Only timing and a fixed driver code cross the boundary. No SQL, parameters,
// connection strings, driver messages, stack traces or result rows.
export function reportReadRecovery(ctx: Context, { started, failed, recovered, code }: ReadRecovery) {
  const sink = ctx.get('monitoring.events') as Recorder | undefined
  if (!sink) return
  const common = {
    action: 'database.persistence.read', origin: 'database', source: 'Server', targetType: 'database',
    operationId: randomUUID(), automaticRetry: true,
  }
  const first = sink.record({
    ...common, attempt: 1, at: failed, durationMs: Math.max(0, failed - started), outcome: 'failure',
    code, error: { code, message: '持久化读取连接中断' },
  })
  void first?.catch(() => {})
  const next = sink.record({
    ...common, attempt: 2, at: recovered, durationMs: Math.max(0, recovered - failed), outcome: 'success',
  })
  void next?.catch(() => {})
}
