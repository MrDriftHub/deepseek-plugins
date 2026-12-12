import type { SessionHeader } from '@deepseek-ai/dsh-session'

type Header = Pick<SessionHeader, 'id' | 'origin' | 'parentSession' | 'cwd'>
type RootOwner = (id: string, cwd: string) => string | undefined

/** Read-only lineage from Host headers. Never register children as writable account Sessions. */
export class SubagentHistory {
  private readonly headers = new Map<string, Header | null>()
  private byAccount?: Map<string, Map<string, string>>

  constructor(private readonly rootOwner: RootOwner, private readonly reserved: (id: string) => boolean) {}

  invalidate(): void { this.byAccount = undefined }

  observe({ id, origin, parentSession, cwd }: Header): boolean {
    const previous = this.headers.get(id)
    if (previous === null || (previous && previous.origin === origin
      && previous.parentSession === parentSession && previous.cwd === cwd)) return false
    // A Session ID has immutable lineage. Conflicting headers must never switch accounts.
    this.headers.set(id, previous ? null : { id, origin, parentSession, cwd })
    this.invalidate()
    return true
  }

  parents(accountId: string): ReadonlyMap<string, string> | undefined {
    this.byAccount ??= this.build()
    return this.byAccount.get(accountId)
  }

  private build(): Map<string, Map<string, string>> {
    const children = new Map<string, string[]>()
    const queue: [string, string][] = []
    const accounts = new Map<string, Map<string, string>>()
    for (const header of this.headers.values()) {
      if (!header?.cwd) continue
      const { id, origin, parentSession, cwd } = header
      if (origin === undefined) {
        const owner = this.rootOwner(id, cwd)
        if (owner !== undefined) queue.push([id, owner])
      } else if (origin === 'subagent' && parentSession && !this.reserved(id)) {
        const siblings = children.get(parentSession) ?? []
        siblings.push(id)
        children.set(parentSession, siblings)
      }
    }
    // Only traverse from verified roots. Orphans and cycles have no path from a root.
    for (const [parent, account] of queue) {
      for (const child of children.get(parent) ?? []) {
        const parents = accounts.get(account) ?? new Map<string, string>()
        parents.set(child, parent)
        accounts.set(account, parents)
        queue.push([child, account])
      }
    }
    return accounts
  }
}
