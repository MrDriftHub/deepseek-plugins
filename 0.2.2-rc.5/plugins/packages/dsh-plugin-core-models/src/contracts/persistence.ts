import type { KvFacet } from '@deepseek-ai/dsh-storage'

/** persistence.models. Owned units: dsh_global_models. */
export interface ModelsPersistenceV1 {
  readonly version: 1
  readonly backend: string
  readonly kv: KvFacet
}
