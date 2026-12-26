import { AsyncLocalStorage } from 'node:async_hooks'
import type { Agent } from '@deepseek-ai/dsh-agent'

// Grant only verified input paths to this live Agent. Daily scratch roots remain isolated.
const chatInputs = new WeakMap<Agent, ReadonlySet<string>>()

export function setChatInputs(agent: Agent, inputs: Iterable<string>): void {
  chatInputs.set(agent, new Set(inputs))
}

export function chatInputsFor(agent: Agent) { return chatInputs.get(agent) }

type PathScope = {
  readonly paths: ReadonlyMap<string, string>
  readonly authorized: () => boolean
}
const paths = new AsyncLocalStorage<PathScope>()

export function withExecutionAttachmentPaths<T>(
  mapping: ReadonlyMap<string, string>, authorized: () => boolean, operation: () => T,
): T {
  return paths.run({ paths: mapping, authorized }, operation)
}

export function executionAttachmentPath(hostPath: string): string | undefined {
  const current = paths.getStore()
  return current?.authorized() ? current.paths.get(hostPath) : undefined
}
