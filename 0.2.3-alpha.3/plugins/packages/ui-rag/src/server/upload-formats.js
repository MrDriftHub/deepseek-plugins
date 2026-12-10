export const MiB = 1024 * 1024
export const DOCUMENT_LIMIT = 8 * MiB
export const ARCHIVE_LIMIT = 32 * MiB
export const ARCHIVE_EXPANDED_LIMIT = 64 * MiB
export const ARCHIVE_ENTRY_LIMIT = 100
export const SELECTION_LIMIT = 20

export const documentTypes = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/plain; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
}
export const archiveSuffixes = [
  '.zip', '.rar', '.7z', '.tar', '.tar.gz', '.tgz', '.tar.bz2', '.tbz2', '.tar.xz', '.txz', '.tar.zst', '.tzst',
]

export function uploadKind(name) {
  const lower = name.toLowerCase()
  if (archiveSuffixes.some((suffix) => lower.endsWith(suffix))) return 'archive'
  if (Object.keys(documentTypes).some((ext) => lower.endsWith('.' + ext))) return 'document'
}

export function uploadLimit(kind) {
  return kind === 'archive' ? ARCHIVE_LIMIT : DOCUMENT_LIMIT
}
