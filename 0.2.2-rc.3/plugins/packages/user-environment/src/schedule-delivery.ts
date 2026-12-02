import { createUserMessage, type ContextFormed, type UserMessage } from '@deepseek-ai/dsh-llm'
import { isRecurringScheduleRecord, renderRecurringReminderBatchFraming, renderReminderFraming, resolveRecurringOccurrence,
  ScheduleId, scheduleDomain, type ScheduleDeliveryReceipt, type ScheduleTask } from '@deepseek-ai/dsh-schedule'
import { SessionId, type SessionEvent, type SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap { schedule: { kind: 'schedule' } & ContextFormed }
}

const instant = z.iso.datetime({ precision: 3 })
const message = z.object({
  id: z.string().min(1).transform(value => value as UserMessage['id']),
  role: z.literal('user'),
  source: z.object({ kind: z.literal('schedule') }).strict(),
  content: z.tuple([z.object({ type: z.literal('text'), text: z.string() }).strict()]),
}).strict()
const deliveryIdentity = {
  targetSessionId: z.string().min(1).transform(SessionId),
  journalOffset: z.number().int().nonnegative(),
  message,
}
const occurrence = {
  scheduledAt: instant,
  nextScheduledAt: instant.optional(),
}

const row = z.object({
  accountId: z.uuid(),
  task: scheduleDomain.tables.tasks.valueSchema,
  delivery: z.object({
    kind: z.enum(['timed', 'manual']),
    ...deliveryIdentity,
    ...occurrence,
  }).strict().optional(),
}).strict()

const batch = z.object({
  ...deliveryIdentity,
  accountId: z.uuid(),
  acknowledgedAt: instant.optional(),
  members: z.array(z.object({ id: z.string().transform(ScheduleId), ...occurrence }).strict()).min(1),
}).strict()

export type ScheduledTask = z.output<typeof row>
export type PendingDelivery = NonNullable<ScheduledTask['delivery']>
export type PendingBatch = z.output<typeof batch>
type DeliveryIdentity = Pick<PendingDelivery, 'targetSessionId' | 'journalOffset' | 'message'>

export const accountScheduleDomain = {
  name: 'dsh_account_schedule', version: 1, layout: 'per-record' as const,
  tables: {
    tasks: { valueSchema: row, __key: undefined as ScheduleTask['record']['id'] | undefined },
    batches: { valueSchema: batch, __key: undefined as UserMessage['id'] | undefined },
  },
}

function reminder(text: string): PendingDelivery['message'] {
  const input: Omit<PendingDelivery['message'], 'id' | 'role'> = {
    content: [{ type: 'text', text }], source: { kind: 'schedule' },
  }
  return createUserMessage(input)
}

export function prepareDelivery(
  task: ScheduleTask, kind: PendingDelivery['kind'], targetSessionId: SessionId,
  scheduledAt: string, nextScheduledAt?: string, journalOffset = 0,
): PendingDelivery {
  return {
    kind, targetSessionId, scheduledAt, nextScheduledAt, journalOffset,
    message: reminder(renderReminderFraming({ ...task.record, scheduledAt })),
  }
}

export function prepareBatch(rows: readonly ScheduledTask[], targetSessionId: SessionId, now: number, journalOffset: number): PendingBatch {
  const accountId = rows[0]?.accountId
  if (accountId === undefined) throw new Error('Scheduled batch has no members')
  const due = rows.map(({ task, accountId: owner }) => {
    const { record, target } = task
    if (owner !== accountId || target.kind !== 'session' || target.sessionId !== targetSessionId || !isRecurringScheduleRecord(record)) {
      throw new Error('Scheduled batch must contain recurring tasks for the same owned Session')
    }
    return { record, ...resolveRecurringOccurrence(record, now) }
  })
  return { accountId, targetSessionId, journalOffset,
    message: reminder(renderRecurringReminderBatchFraming(due)),
    members: due.map(({ record, occurrenceAt, nextScheduledAt }) => ({ id: record.id, scheduledAt: occurrenceAt, nextScheduledAt })),
  }
}

function containsDelivery(event: SessionEvent, id: UserMessage['id']): boolean {
  return event.type === 'agent/inbox/spliced'
    ? event.data.inserted.some(item => item.id === id && item.source.kind === 'schedule')
    : event.type === 'user/message' && event.data.id === id && event.data.source.kind === 'schedule'
}

async function storedDelivery(ctx: Context, delivery: DeliveryIdentity, signal: AbortSignal): Promise<boolean> {
  const handle = await ctx.sessionPersistence.open(delivery.targetSessionId, 'read', { signal })
  try {
    const batch = 256
    for (let offset = delivery.journalOffset; ; offset += batch) {
      const { events } = await handle.read(offset, batch, { signal })
      if (events.some(event => containsDelivery(event, delivery.message.id))) return true
      if (events.length < batch) return false
    }
  } finally { await handle.close() }
}

/** Restore a durable inbox message without opening completed conversations. */
export async function restoreReminder(
  ctx: Context, activate: () => Promise<Agent>, receipt: ScheduleDeliveryReceipt, signal: AbortSignal,
  watch: (agent: Agent) => void,
): Promise<void> {
  const handle = await ctx.sessionPersistence.open(receipt.targetSessionId, 'read', { signal })
  const pending = { 'next-turn': [] as string[], 'next-step': [] as string[] }
  try {
    const batch = 256
    for (let offset = 0; ; offset += batch) {
      const { events } = await handle.read(offset, batch, { signal })
      for (const event of events) {
        if (event.type === 'agent/inbox/spliced') {
          const { target, start, removedCount, inserted } = event.data
          pending[target].splice(start, removedCount ?? 0, ...inserted.map(item => item.id))
        }
      }
      if (events.length < batch) break
    }
  } finally { await handle.close() }
  if (!pending['next-turn'].includes(receipt.messageId) && !pending['next-step'].includes(receipt.messageId)) return
  const agent = await activate()
  if (agent.id !== receipt.targetSessionId) throw new Error('Scheduled recovery target changed')
  signal.throwIfAborted()
  const queued = [...agent.inbox.nextTurn, ...agent.inbox.nextStep].find(item => item.id === receipt.messageId)
  if (queued === undefined) return
  if (wakeQueued(agent, queued.id) && !await ctx.sessions.flush(agent.session)) {
    throw new Error('Recovered scheduled delivery was not acknowledged')
  }
  watch(agent)
}

/** A durable reserved identity is the same after a retry, even if receipt storage failed. */
export async function deliverReserved(
  ctx: Context, agent: Agent, delivery: DeliveryIdentity, signal: AbortSignal,
): Promise<void> {
  if (agent.id !== delivery.targetSessionId || agent.session.id !== delivery.targetSessionId) {
    throw new Error('Scheduled delivery target changed')
  }
  const seen = agent.session.snapshotEvents(delivery.journalOffset as SessionLogOffset)
    .some(event => containsDelivery(event, delivery.message.id))
  const stored = await storedDelivery(ctx, delivery, signal)
  signal.throwIfAborted()
  if (!stored && !seen) agent.followup(delivery.message)
  else if (!wakeQueued(agent, delivery.message.id) && stored) return
  if (!await ctx.sessions.flush(agent.session) || !await storedDelivery(ctx, delivery, signal)) {
    throw new Error('Session persistence did not acknowledge the scheduled delivery')
  }
}

function wakeQueued(agent: Agent, id: UserMessage['id']): boolean {
  if (agent.status !== 'idle') return false
  const queued = [...agent.inbox.nextTurn, ...agent.inbox.nextStep].find(item => item.id === id)
  if (queued === undefined) return false
  agent.inbox.remove(queued.id)
  agent.followup(queued)
  return true
}
