import type { RemoteStreamHandle, TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'

export interface ApprovalView {
  readonly id: string
  readonly sessionId: string
  readonly toolName: string
  readonly callId?: string
  readonly reason?: string
  readonly displayReason?: { readonly en: string; readonly [locale: string]: string }
}

export interface ApprovalSnapshot {
  readonly revision: string
  readonly requests: readonly ApprovalView[]
}

export const approvalFeedEndpoint = 'accountApprovals/watch'
export const approvalFeedService = 'accountApprovals'

type Watch = (signal?: AbortSignal) => RemoteStreamHandle<ApprovalSnapshot, never>

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertRemoteMap { 'accountApprovals/watch': Watch }
  interface TypertRemoteNamespaceMap { accountApprovals: { watch: Watch } }
}

export const approvalFeed = {
  package: 'dsh-plugin-user-environment',
  descriptors: [{
    id: 'dsh-plugin-user-environment#accountApprovals/watch',
    service: approvalFeedService,
    namespace: approvalFeedService,
    method: 'watch',
    mode: 'stream',
    invocation: { kind: 'direct' },
    parameters: [],
    cancellation: { parameter: 'signal' },
    result: { mode: 'strict', typeSymbol: 'dsh-plugin-user-environment#ApprovalSnapshot', create: () => ({ parse: parseSnapshot }) },
  }],
} satisfies TypertRemoteContribution

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isApprovalView(value: unknown): value is ApprovalView {
  if (!record(value)) return false
  const { id, sessionId, toolName, callId, reason, displayReason } = value
  return typeof id === 'string' && typeof sessionId === 'string' && typeof toolName === 'string'
    && (callId === undefined || typeof callId === 'string') && (reason === undefined || typeof reason === 'string')
    && (displayReason === undefined || (record(displayReason) && typeof displayReason.en === 'string'
      && Object.values(displayReason).every(item => typeof item === 'string')))
}

function parseSnapshot(value: unknown): ApprovalSnapshot {
  if (!record(value) || typeof value.revision !== 'string' || !Array.isArray(value.requests)
    || !value.requests.every(isApprovalView)) throw new Error('Invalid approval snapshot')
  return { revision: value.revision, requests: value.requests }
}
