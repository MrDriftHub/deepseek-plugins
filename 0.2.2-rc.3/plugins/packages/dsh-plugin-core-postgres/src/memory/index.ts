import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { MemoryRequest, MemoryStorage, MemoryStorageState } from '../contracts/memory.js'
import type { PostgresDatabase } from '../database/index.js'
import { documentStore } from '../settings/documents.js'
import { identifier, readPage, readSources, type Ownership } from './sources.js'

export const name = 'memory-persistence-postgres'
export const inject = ['postgresPersistence']

interface OwnershipState {
  accountOfSession(id: string): string | undefined
  ownsSession(owner: string, id: string): boolean
}
interface Access {
  authorizeUser(id: string, cap: string): { user: { id: string } } | undefined
}

export function createMemoryPersistence(db: PostgresDatabase, owns: Ownership = () => false) {
  let closed = false
  const settings = documentStore(db, 'dsh_memory_compaction')
  const guard = () => {
    if (closed) throw new Error('Memory storage closed')
  }
  async function execute(input: MemoryRequest): Promise<unknown> {
    switch (input.op) {
      case 'readSettings':
        return settings.read()
      case 'saveSettings':
        return settings.save(input.expected, input.next, guard)
      case 'sourcePage':
        return readPage(db, owns, input)
      case 'readSourceBatch':
        return readSources(db, owns, input)
      default:
        throw new Error('Unsupported memory operation')
    }
  }
  // Only data crosses the slot. Never expose a pooled connection or a callable
  // transaction; each response belongs to this request and is not broadcast.
  const slot: MemoryStorage = Object.freeze({
    version: 4 as const,
    async request<R>(request: MemoryRequest) {
      guard()
      const input = structuredClone(request)
      const requestId = input.requestId ?? randomUUID()
      identifier(requestId)
      const result = (await execute(input)) as R
      guard()
      return Object.freeze({ requestId, result })
    },
  })
  const state: MemoryStorageState = Object.freeze({
    version: 4 as const,
    get ready() {
      return !closed
    },
  })
  async function close() {
    closed = true
  }
  return { slot, state, close }
}

export function apply(ctx: Context) {
  const db = ctx.postgresPersistence
  const { slot, state, close } = createMemoryPersistence(db, (owner, id) => {
    const sessions: OwnershipState | undefined = ctx.get('platform.sessionOwnership')
    const users: Access | undefined = ctx.get('userAuth')
    return (
      users?.authorizeUser(owner, 'system.self.access')?.user.id === owner &&
      sessions?.accountOfSession(id) === owner &&
      sessions.ownsSession(owner, id)
    )
  })
  ctx.effect(() => {
    const detach = db.registerDrain(close)
    return () => {
      detach()
      return close()
    }
  }, 'memory-persistence-postgres.storage')
  ctx.provide('memory.storage.state', state)
  ctx.provide('memory.storage', slot)
}
