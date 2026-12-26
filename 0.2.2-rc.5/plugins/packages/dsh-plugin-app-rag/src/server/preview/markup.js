import { parseFragment } from 'parse5'
import mammoth from 'mammoth'
import { fromMarkdown } from 'mdast-util-from-markdown'

const allowed = new Set('p br strong em b i u s ol ul li pre code blockquote table thead tbody tr td th h1 h2 h3 h4 h5 h6 hr sup sub'.split(' '))
const mdTags = { paragraph:'p', strong:'strong', emphasis:'em', listItem:'li', blockquote:'blockquote', break:'br', thematicBreak:'hr' }
const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function markup(node) {
  if (['script','style'].includes(node.tagName) || node.type === 'html') return ''
  if (node.nodeName === '#text' || node.type === 'text') return escape(node.value)
  if (node.type === 'code') return '<pre><code>' + escape(node.value) + '</code></pre>'
  if (node.type === 'inlineCode') return '<code>' + escape(node.value) + '</code>'
  const children = (node.childNodes || node.children || []).map(markup).join('')
  const tag = node.tagName || mdTags[node.type] || (node.type === 'heading' && 'h' + node.depth)
    || (node.type === 'list' && (node.ordered ? 'ol' : 'ul'))
  if (!allowed.has(tag)) return children
  if (tag === 'br' || tag === 'hr') return '<' + tag + '>'
  return '<' + tag + '>' + children + '</' + tag + '>'
}

export async function renderMarkup(name, bytes) {
  if (/\.md$/i.test(name)) return markup(fromMarkdown(new TextDecoder().decode(bytes)))
  const doc = await mammoth.convertToHtml({buffer: Buffer.from(bytes)}, {
    externalFileAccess: false, convertImage: mammoth.images.imgElement(async () => ({src:''})),
  })
  return markup(parseFragment(doc.value))
}
