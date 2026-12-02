import type { Context } from '@deepseek-ai/cordis'

/**
 * Minimal ownership state the platform publishes for platform-mode attachments.
 *
 * The consumer only reads these two facts; it never imports the publisher's
 * module, classes or types. Until the platform registers the service, platform
 * attachment mode refuses to start instead of silently serving unleased data.
 */
export interface PersistenceOwnershipState {
  readonly ready: Promise<void>
  assertActive(): void
}

/** Versioned service name. The platform provides it; this package only reads it. */
export const PERSISTENCE_OWNERSHIP_SERVICE = 'persistenceOwnership'

export function resolvePersistenceOwnership(ctx: Context): PersistenceOwnershipState | undefined {
  const candidate = ctx.get(PERSISTENCE_OWNERSHIP_SERVICE) as Partial<PersistenceOwnershipState> | undefined
  if (!candidate) return undefined
  if (typeof candidate.assertActive !== 'function' || typeof candidate.ready?.then !== 'function') {
    throw new Error(`The ${PERSISTENCE_OWNERSHIP_SERVICE} service must expose ready and assertActive().`)
  }
  return candidate as PersistenceOwnershipState
}
