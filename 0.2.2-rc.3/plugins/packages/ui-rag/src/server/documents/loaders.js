import { fileURLToPath } from 'node:url'
import { documentFormats } from '../imports/formats.js'

// PDFLoader accepts a PDF.js provider. Keep local CMaps, fonts and the physical page limit.
async function loadPdf(blob) {
  const { PDFLoader } = await import('@langchain/community/document_loaders/fs/pdf')
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const assets = import.meta.resolve('pdfjs-dist/package.json')
  let task
  const loader = new PDFLoader(blob, { pdfjs: async () => ({
    version: pdfjs.version,
    getDocument(options) {
      task = pdfjs.getDocument({ ...options, useSystemFonts: false, disableFontFace: true,
        standardFontDataUrl: fileURLToPath(new URL('standard_fonts/', assets)),
        cMapUrl: fileURLToPath(new URL('cmaps/', assets)), cMapPacked: true })
      return { promise: task.promise.then(pdf => {
        if (pdf.numPages > 1200) throw new Error('文档页数过多，请拆分后上传')
        return pdf
      }) }
    },
  }) })
  try { return await loader.load() } finally { await task?.destroy() }
}

function decodeText(bytes, csv) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch (error) {
    if (!csv) throw error
    return new TextDecoder('gb18030', { fatal: true }).decode(bytes)
  }
}

export async function loadDocuments(kind, bytes) {
  const format = documentFormats[kind]
  if (!Object.hasOwn(documentFormats, kind)) throw new Error('文件类型不受支持')
  const blob = new Blob([bytes], { type: format.mime })
  switch (format.loader) {
    case 'PDFLoader': return loadPdf(blob)
    case 'DocxLoader': {
      const { DocxLoader } = await import('@langchain/community/document_loaders/fs/docx')
      return new DocxLoader(blob, { type: kind }).load()
    }
    case 'PPTXLoader': {
      const { PPTXLoader } = await import('@langchain/community/document_loaders/fs/pptx')
      return new PPTXLoader(blob).load()
    }
    case 'CSVLoader': {
      const { CSVLoader } = await import('@langchain/community/document_loaders/fs/csv')
      return new CSVLoader(new Blob([decodeText(bytes, true)])).load()
    }
    case 'TextLoader': {
      const { TextLoader } = await import('@langchain/classic/document_loaders/fs/text')
      return new TextLoader(new Blob([decodeText(bytes, false)])).load()
    }
    default: throw new Error('文件类型不受支持')
  }
}
