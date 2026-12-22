import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionTrustRequest, PeerAdmission, PeerScope } from '@deepseek-ai/dsh-client-connection'

declare module '@deepseek-ai/cordis' {
  interface Events {
    'user-auth/session-revoked'(sessionId: string): void
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    readonly dshAccount: { readonly kind: 'dshAccount'; readonly accountId: string; readonly sessionId: string }
  }
}

interface Identity {
  readonly user: { readonly id: string }
  readonly session: { readonly id: string }
  readonly authorization: { readonly role: string; readonly capabilities: readonly string[] }
}

/** Only the public identity and admission operations consumed by this gateway. */
interface Authentication {
  webOrigin(request: ConnectionTrustRequest): URL | undefined
  checkedWebOrigin(request: ConnectionTrustRequest, allowEntryDocument?: boolean): URL | undefined
  admitNative(request: ConnectionTrustRequest): PeerAdmission
  identityOf(peer: PeerScope): Identity | undefined
  authorizeSession(sessionId: string, capability: 'system.self.access' | 'platform.settings.read'): Identity | undefined
}

export function authentication(ctx: Context): Authentication | undefined {
  return ctx.get('userAuth') as Authentication | undefined
}
