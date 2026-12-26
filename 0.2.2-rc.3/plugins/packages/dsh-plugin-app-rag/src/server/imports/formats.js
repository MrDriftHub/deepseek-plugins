export const MiB = 1024 * 1024
export const DOCUMENT_LIMIT = 8 * MiB
export const ARCHIVE_LIMIT = 32 * MiB
export const ARCHIVE_EXPANDED_LIMIT = 64 * MiB
export const ARCHIVE_ENTRY_LIMIT = 100
export const SELECTION_LIMIT = 20

export const documentFormats = {
  pdf: { mime: 'application/pdf', loader: 'PDFLoader', preview: 'pdf' },
  doc: { mime: 'application/msword', loader: 'DocxLoader', preview: 'body' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', loader: 'DocxLoader', preview: 'markup' },
  csv: { mime: 'text/csv', loader: 'CSVLoader', preview: 'body' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', loader: 'PPTXLoader', preview: 'body' },
  md: { mime: 'text/plain; charset=utf-8', loader: 'TextLoader', preview: 'markup' },
  txt: { mime: 'text/plain; charset=utf-8', loader: 'TextLoader', preview: 'text' },
}
export const documentTypes = Object.fromEntries(Object.entries(documentFormats).map(([ext, format]) => [ext, format.mime]))
export const archiveSuffixes = [
  '.zip', '.rar', '.7z', '.tar', '.tar.gz', '.tgz', '.tar.bz2', '.tbz2', '.tar.xz', '.txz', '.tar.zst', '.tzst',
]

export function unsupportedFormat(name) {
  const suffix = /\.([a-z0-9]{1,16})$/i.exec(name)?.[1].toLowerCase()
  return suffix ? '不支持解析 .' + suffix + ' 格式文件' : '无法识别文件格式，请检查扩展名'
}

export function uploadKind(name) {
  const lower = name.toLowerCase()
  if (archiveSuffixes.some((suffix) => lower.endsWith(suffix))) return 'archive'
  if (Object.keys(documentTypes).some((ext) => lower.endsWith('.' + ext))) return 'document'
}

export function uploadLimit(kind) {
  return kind === 'archive' ? ARCHIVE_LIMIT : DOCUMENT_LIMIT
}
