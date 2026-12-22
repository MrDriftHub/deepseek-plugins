import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { PostgresDatabase } from '../database/index.js'
import type { MemoryRequest } from '../contracts/memory.js'
import { storageId } from '../session/storage-id.js'

export type Ownership = (owner: string, session: string) => boolean

export function identifier(id: unknown): asserts id is string {
  if (
    typeof id !== 'string' ||
    !id ||
    id.length > 2048 ||
    id.includes('\0') ||
    Object.hasOwn(Object.prototype, id)
  )
    throw new Error('Invalid identifier')
}

interface Stored {
  header: { id: string }
  seq: string
  event: SessionEvent
}

// Both access paths stay within the committed, non-inherited part of one session.
async function messages(
  db: PostgresDatabase,
  owns: Ownership,
  owner: string,
  session: string,
  filter: string,
  params: unknown[],
) {
  if (!owns(owner, session)) return []
  const { rows } = await db.read((pool) =>
    pool.query<Stored>(
      `SELECT s.header,e.seq,e.event
       FROM ${db.table('session_events')} e
       JOIN ${db.table('sessions')} s ON s.namespace=e.namespace AND s.id=e.session_id
       WHERE s.namespace=$1 AND s.id=$2 AND e.seq>=s.inherited_event_count AND e.seq<s.next_seq
         AND e.event->>'type' IN ('user/message','assistant/message')
         AND NOT EXISTS (SELECT FROM ${db.table('session_purges')} p WHERE p.namespace=s.namespace AND p.id=s.id)
         ${filter}`,
      [db.namespace, storageId(session), ...params],
    ),
  )
  if (!owns(owner, session)) return []
  return rows.filter((r) => r.header.id === session && r.event.seq === Number(r.seq)).map((r) => r.event)
}

export async function readSources(
  db: PostgresDatabase,
  owns: Ownership,
  { owner, sources }: Extract<MemoryRequest, { op: 'readSourceBatch' }>,
) {
  identifier(owner)
  if (!Array.isArray(sources) || sources.length !== 1) throw new Error('Invalid source batch')
  const [{ session, seqs }] = sources
  identifier(session)
  if (!Array.isArray(seqs) || seqs.length > 4096) throw new Error('Invalid source batch')
  for (const seq of seqs)
    if (!Number.isSafeInteger(seq) || seq < 0) throw new Error('Invalid source position')
  if (!seqs.length) return []
  const events = await messages(db, owns, owner, session, 'AND e.seq=ANY($3::bigint[]) ORDER BY e.seq', [seqs])
  return events.length ? [{ session, events }] : []
}

export async function readPage(
  db: PostgresDatabase,
  owns: Ownership,
  { owner, session, limit, before, since }: Extract<MemoryRequest, { op: 'sourcePage' }>,
) {
  identifier(owner)
  identifier(session)
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 512 ||
    !Number.isSafeInteger(since) ||
    since < 0 ||
    (before !== undefined && (!Number.isSafeInteger(before) || before < 0))
  )
    return []
  return messages(
    db,
    owns,
    owner,
    session,
    `AND ($3::bigint IS NULL OR e.seq<$3) AND (e.event->>'time')::bigint >= $4 ORDER BY e.seq DESC LIMIT $5`,
    [before ?? null, since, limit],
  )
}
