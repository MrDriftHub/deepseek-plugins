import type { WorkspaceFileSearchRequest } from '@deepseek-ai/dsh-api-workspace-files'

export type WorkspaceSearchExecutable = { readonly packaged: string } & (
  | { readonly kind: 'ripgrep'; readonly remote: string }
  | { readonly kind: 'directory-scan'; readonly inputs: WorkspaceFileSearchRequest; readonly maxEntries: number }
)
