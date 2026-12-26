/**
 * Structural faces of the Host and Client runtime this plugin runs on.
 *
 * The plugin is installed into a DSH profile and resolves its peers from that
 * installation at runtime, so the source declares only the members it uses
 * instead of importing another package's declarations.
 * @module app-prompt/types
 */

/** Cordis context subset used by the plugin halves. */
export interface Context {
  inject(names: string[], setup: (scope: Context) => void): void
  /** Read a service by name; undefined when the deployment does not provide it. */
  get(name: string): unknown
  /** Register a disposable effect; the factory returns its own disposer. */
  effect(factory: () => () => void, label?: string): void
  /** Observe an official Client lifecycle event. */
  on(event: 'connection/reset', listener: () => void): () => void
  on(event: 'system-prompt/assemble', handler: (
    assembly: { sections: { name: string; text: string; order: number; complete?: boolean; retire?: boolean }[] },
    context: { agent?: { session: { id: string } } }, next: () => Promise<unknown>
  ) => Promise<unknown>): () => void
}
