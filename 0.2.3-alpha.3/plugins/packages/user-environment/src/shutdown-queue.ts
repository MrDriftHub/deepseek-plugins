import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionEvent, UserMessage } from '@deepseek-ai/dsh-session'

const targets = ['next-step', 'next-turn'] as const
type InboxTarget = typeof targets[number]

export interface ShutdownQueue {
  readonly sessionId: string
  readonly accountId: string
  readonly kind?: 'ordinary'
  readonly workspaceId?: string
  readonly cwd: string
  readonly offset: number
  readonly inbox: Readonly<Record<InboxTarget, readonly string[]>>
}

export function isAcceptedInput(message: UserMessage): boolean {
  const { source } = message
  return source.kind === 'schedule' || ((source.kind === 'user' || source.kind === 'retry') && 'rpcId' in source)
}

export function captureShutdownQueue(agent: Agent, owner: Pick<ShutdownQueue, 'accountId' | 'kind' | 'workspaceId' | 'cwd'>): ShutdownQueue | undefined {
  const nextStep = agent.inbox.nextStep
  const nextTurn = agent.inbox.nextTurn
  if (![...nextStep, ...nextTurn].some(isAcceptedInput)) return undefined
  return {
    ...owner, sessionId: agent.id, offset: agent.session.seq,
    inbox: { 'next-step': nextStep.map(message => message.id), 'next-turn': nextTurn.map(message => message.id) },
  }
}

export function parseShutdownQueue(value: unknown): ShutdownQueue | undefined {
  if (value === null || typeof value !== 'object') return
  const queue = value as Partial<ShutdownQueue>
  if (typeof queue.sessionId !== 'string' || typeof queue.accountId !== 'string'
    || (queue.kind === 'ordinary' ? queue.workspaceId !== undefined : queue.kind !== undefined || !queue.workspaceId || typeof queue.workspaceId !== 'string')
    || typeof queue.cwd !== 'string'
    || typeof queue.offset !== 'number' || !Number.isSafeInteger(queue.offset) || queue.offset < 0
    || !targets.every(target => Array.isArray(queue.inbox?.[target]) && queue.inbox[target].every(id => typeof id === 'string'))) return
  return queue as ShutdownQueue
}

/** Recover only an unchanged queue whose first following mutations were the stock full-driver clear. */
export function recoverShutdownQueue(queue: ShutdownQueue, events: readonly SessionEvent[]): readonly {
  readonly target: InboxTarget; readonly message: UserMessage
}[] {
  if (queue.offset > events.length) return []
  const inbox: Record<InboxTarget, UserMessage[]> = { 'next-step': [], 'next-turn': [] }
  const seen = new Set<string>()
  const cleared = new Set<InboxTarget>()
  const expected = targets.filter(target => queue.inbox[target].length > 0)
  for (const event of events) {
    if (event.type === 'user/message') seen.add(event.data.id)
    if (event.type !== 'agent/inbox/spliced') continue
    const { target, start, removedCount = 0, inserted, outcome } = event.data
    if (event.seq < queue.offset) {
      inbox[target].splice(start, removedCount, ...inserted)
      continue
    }
    if (cleared.size < expected.length) {
      if (target !== expected[cleared.size] || start !== 0 || removedCount !== queue.inbox[target].length
        || inserted.length !== 0 || outcome !== 'canceled') return []
      cleared.add(target)
      continue
    }
    // A later insertion is an already restored or independently replaced identity.
    for (const message of inserted) seen.add(message.id)
  }
  if (cleared.size !== expected.length || !targets.every(target =>
    inbox[target].length === queue.inbox[target].length && inbox[target].every((message, index) => message.id === queue.inbox[target][index]))) return []
  return targets.flatMap(target => inbox[target].filter(message => !seen.has(message.id) && isAcceptedInput(message))
    .map(message => ({ target, message })))
}
