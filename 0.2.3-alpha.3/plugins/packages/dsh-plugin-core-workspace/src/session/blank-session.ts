import type { Context } from '@deepseek-ai/cordis'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'

const initialization = ['permission/preset', 'sandbox/mode', 'approval/policy']

// The list's "blank" means no turn has started. A command, title, queued input
// or changed setting can already belong to that thread before the first turn.
export function onlyInitialization(events: readonly { type: string; data: unknown }[]): boolean {
  const last = events.at(-1)
  const resumed = last?.type === 'session/end-seed'
  if (resumed && (!last.data || typeof last.data !== 'object' || Array.isArray(last.data)
    || Object.keys(last.data).length !== 0)) return false
  const count = events.length - Number(resumed)
  return count === 0 || (count === initialization.length && initialization.every((type, i) => events[i].type === type))
}

export function possibleBlank(header: SessionHeader, count?: number): boolean {
  return header.origin === undefined && header.parentSession === undefined && !header.isSeeded
    && (count === undefined || count <= initialization.length + 1)
}

/** Use the live log when attached. Never prepare a chat history just to choose an empty thread. */
export async function blankLength(ctx: Context, id: SessionId, cwd: string, preset: string | undefined,
  signal: AbortSignal): Promise<number | undefined> {
  using observed = await ctx.sessionQuery.observeSession(id, { signal, projectionMode: 'none' })
  const { header, cursor } = observed
  if (header.id !== id || header.cwd !== cwd || header.agentPreset !== preset
    || observed.inheritedEventCount !== 0 || !possibleBlank(header, cursor + 1)
    || !onlyInitialization(observed.events)) return
  return cursor + 1
}
