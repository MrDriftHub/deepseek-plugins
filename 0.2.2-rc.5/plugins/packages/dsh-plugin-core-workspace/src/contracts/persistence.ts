import type { KvFacet } from '@deepseek-ai/dsh-storage'

/** persistence.workspace. Owned units: dsh_central_session_ownership, dsh_central_account_archives, dsh_central_workspaces. */
export interface WorkspacePersistenceV1 {
  readonly version: 1
  readonly backend: string
  readonly kv: KvFacet
}

import type { SessionId } from '@deepseek-ai/dsh-session'
export type { SessionPersistence } from '@deepseek-ai/dsh-session-persistence'

export interface SessionWritePosition {
  cursor: number
  revision: string
}

/** Trusted Host capability. The caller owns authorization and Agent shutdown. */
export interface CentralSessionPurgeV1 {
  readonly version: 1
  purge(sessionId: SessionId, signal?: AbortSignal): Promise<void>
}

export interface CentralSessionDurabilityV1 {
  readonly version: 1
  readonly backend: string
  readonly generation: string
  readonly ready: Promise<void>
  readonly available: boolean
}
