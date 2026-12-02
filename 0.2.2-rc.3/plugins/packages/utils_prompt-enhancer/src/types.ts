/**
 * Structural faces of the Host and Client runtime this plugin runs on.
 *
 * The plugin is installed into a DSH profile and resolves its peers from that
 * installation at runtime, so the source declares only the members it uses
 * instead of importing another package's declarations.
 * @module prompt-enhancer/types
 */

/** Cordis context subset used by the plugin halves. */
export interface Context {
  /** Read a service by name; undefined when the deployment does not provide it. */
  get(name: string): unknown
  /** Register a disposable effect; the factory returns its own disposer. */
  effect(factory: () => () => void, label?: string): void
  /** Observe an official Client lifecycle event. */
  on?(event: 'connection/reset', listener: () => void): () => void
}

/** A configuration value the Settings domain may replace without a restart. */
export interface Volatile<T> {
  get(): T
}

/** JSON-shaped value accepted by the Host settings transport. */
export type JsonValue = string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue }

/** One atomic settings write. */
export interface FieldOp {
  readonly op: 'set'
  readonly path: readonly string[]
  readonly value: unknown
}
