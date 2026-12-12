export const MiB: number
export const DOCUMENT_LIMIT: number
export const ARCHIVE_LIMIT: number
export const ARCHIVE_EXPANDED_LIMIT: number
export const ARCHIVE_ENTRY_LIMIT: number
export const SELECTION_LIMIT: number
export const documentFormats: Record<string, { mime: string; loader: string; preview: string }>

export const documentTypes: Record<string, string>
export const archiveSuffixes: readonly string[]
export function unsupportedFormat(name: string): string
export function uploadKind(name: string): 'archive' | 'document' | undefined
export function uploadLimit(kind: 'archive' | 'document'): number
