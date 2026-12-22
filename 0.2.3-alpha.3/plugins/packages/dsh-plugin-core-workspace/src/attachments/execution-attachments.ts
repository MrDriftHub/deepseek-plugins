import { AsyncLocalStorage } from 'node:async_hooks'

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
