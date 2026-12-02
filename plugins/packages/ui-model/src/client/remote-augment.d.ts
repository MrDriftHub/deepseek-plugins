/**
 * Official ClientRemote is generated from the Host's registered Remote
 * namespaces; the published package ships without the generated credential
 * namespace. The Models settings page talks to the shell's credential Remote,
 * so declare that surface here instead of importing generated types.
 */
import type { CredentialInfo } from '@deepseek-ai/dsh-credentials'

type RemoteResult<T> = { ok: true; value: T } | { ok: false; error: { code?: string; message: string } }

declare module '@deepseek-ai/dsh-api-gateway/client' {
  interface ClientRemote {
    credentials: {
      describe(refs: readonly string[]): Promise<RemoteResult<Record<string, CredentialInfo>>>
      set(ref: string, value: string): Promise<RemoteResult<unknown>>
      unset(ref: string): Promise<RemoteResult<unknown>>
    }
    settings: {
      mutate(ns: string, ops: readonly unknown[], expectedRevision: string | number | undefined): Promise<RemoteResult<unknown>>
    }
  }
}

export {}
