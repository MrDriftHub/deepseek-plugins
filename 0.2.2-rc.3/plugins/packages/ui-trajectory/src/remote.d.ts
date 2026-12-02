/** Plugin-owned type projection of the maintained toolResults Remote descriptor. */
import type { RemoteResult, RemoteStreamHandle } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionToolResultRequest, SessionToolResultValue } from './types.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertRemoteNamespace$746f6f6c526573756c7473 {
    availability: () => Promise<RemoteResult<boolean>>
    watch: (request: SessionToolResultRequest, signal?: AbortSignal) => RemoteStreamHandle<SessionToolResultValue, never>
  }
  interface TypertRemoteMap {
    'toolResults/availability': () => Promise<RemoteResult<boolean>>
    'toolResults/watch': (request: SessionToolResultRequest, signal?: AbortSignal) => RemoteStreamHandle<SessionToolResultValue, never>
  }
  interface TypertRemoteNamespaceMap {
    toolResults: TypertRemoteNamespace$746f6f6c526573756c7473
  }
}
