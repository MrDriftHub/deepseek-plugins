import { fromMarkdown } from 'mdast-util-from-markdown'
import { parseFragment } from 'parse5'

// A target in markup can be a web reference or a local file. Classify by
// syntax only. Never resolve a host, open a file or evaluate a field.
const fileRoot = /^(?:file:|[a-z]:[\\/]|\\\\|~[\\/]|\.{1,2}[\\/])/i
const webRoot = /^(?:[a-z][a-z\d+.-]*:|www\.|\/\/|[#?])/i
const domain = /(?<![a-z\d_@.-])(?:www\.|localhost:\d+|(?:\d{1,3}\.){3}\d{1,3}(?=:\d|\/)|(?:[a-z\d-]{1,63}\.)+(?:com|org|net|edu|gov|mil|cn|io|ai|co|dev|app|info|top|me|xyz|site|tech|online|cloud|uk|de|jp)(?![a-z\d_-]))/i

function removeTarget(target, { links, paths }) {
  const value = target.trim()
  if (fileRoot.test(value)) return paths
  if (!value || webRoot.test(value) || value.search(domain) === 0 || /^[^\s@/]+@[^\s@/]+$/.test(value)) return links
  // Site-relative hrefs and relative file names can represent either.
  return links || (paths && /[\\/]|\.[a-z\d]{1,12}(?:[?#]|$)/i.test(value))
}

// Use source offsets so unrelated formatting, line breaks and the syntax of
// unselected references survive intact. An outer edit can contain another.
function editSource(text, edits) {
  let result = '', cursor = 0
  for (const [start, end, value = ''] of edits.sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
    if (start < cursor) continue
    result += text.slice(cursor, start) + value
    cursor = end
  }
  return result + text.slice(cursor)
}

function markdown(text, config) {
  if (!/\][(:]/.test(text)) return text
  const edits = [], definitions = new Map(), references = []
  const stack = [fromMarkdown(text)]
  while (stack.length) {
    const node = stack.pop()
    if (node.type === 'definition') {
      if (!definitions.has(node.identifier)) definitions.set(node.identifier, node.url)
      if (removeTarget(node.url, config)) edits.push([node.position.start.offset, node.position.end.offset])
    } else if (['link', 'image', 'linkReference', 'imageReference'].includes(node.type)) {
      references.push(node)
    }
    if (node.children) for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i])
  }
  for (const node of references) {
    const url = node.url ?? definitions.get(node.identifier)
    if (url === undefined || !removeTarget(url, config)) continue
    const start = node.position.start.offset, end = node.position.end.offset
    if (node.children?.length && text[start] === '[') {
      edits.push([start, node.children[0].position.start.offset], [node.children.at(-1).position.end.offset, end])
    } else edits.push([start, end, node.alt ?? ''])
  }
  text = editSource(text, edits)
  // Some exporters omit the blank line before a reference definition or
  // leave spaces in a file target. CommonMark treats these as literal text.
  if (text.includes('][') && text.includes(']:')) {
    const loose = new Set()
    text = text.replace(/^ {0,3}\[([^\[\]\n]+)\]:[ \t]*(?:<([^>\n]+)>|(\S+))(?:[ \t]+["'(].*)?$/gm,
      (whole, label, angled, target) => {
        if (!removeTarget(angled ?? target, config)) return whole
        loose.add(label.toLowerCase())
        return ''
      })
    text = text.replace(/!?\[([^\[\]\n]+)\]\[([^\[\]\n]*)\]/g,
      (whole, label, key) => loose.has((key || label).toLowerCase()) ? label : whole)
  }
  return text.replace(/!?\[([^\[\]\n]*)\]\(([^()\n]*)\)/g,
    (whole, label, target) => removeTarget(target, config) ? label : whole)
}

const addressAttributes = new Set([
  'href', 'src', 'srcset', 'data-src', 'data-srcset', 'poster', 'action', 'formaction',
  'background', 'cite', 'xlink:href',
])
function html(text, config) {
  if (!/<[a-z]/i.test(text) || !/(?:href|src(?:set)?|poster|action|background|cite|data)\s*=/i.test(text)) return text
  const edits = [], stack = [parseFragment(text, { sourceCodeLocationInfo: true })]
  while (stack.length) {
    const node = stack.pop()
    if (node.childNodes) for (const child of node.childNodes) stack.push(child)
    const loc = node.sourceCodeLocation
    if (!loc?.startTag) continue
    for (const { name, value } of node.attrs) {
      if (!addressAttributes.has(name) && !(name === 'data' && node.tagName === 'object')) continue
      if (!removeTarget(value, config)) continue
      if (node.tagName === 'img') {
        edits.push([loc.startTag.startOffset, loc.startTag.endOffset, node.attrs.find(a => a.name === 'alt')?.value ?? ''])
        break
      }
      if (['a', 'area', 'link', 'source'].includes(node.tagName)) {
        edits.push([loc.startTag.startOffset, loc.startTag.endOffset])
        if (loc.endTag) edits.push([loc.endTag.startOffset, loc.endTag.endOffset])
        break
      }
      const attr = loc.attrs[name]
      if (attr) edits.push([attr.startOffset, attr.endOffset])
    }
  }
  return editSource(text, edits)
}

function fields(text, config) {
  if (!/(?:HYPERLINK|INCLUDEPICTURE|INCLUDETEXT)/i.test(text)) return text
  // Word can expose the instruction and displayed result separately. Keep
  // the result. Most DOCX loaders already return only the displayed text.
  return text.replace(/(?:\{|\x13)[ \t]*(?:HYPERLINK|INCLUDEPICTURE|INCLUDETEXT)[ \t]+("[^"\n]*"|[^\s"{}\x14\x15]+)(?:[ \t][^{}\x14\x15\n]*)?(?:\x14([^\x15\n]*))?[}\x15]/gi,
    (whole, target, result) => removeTarget(target.replace(/^"|"$/g, ''), config) ? result ?? '' : whole)
    .replace(/=?\bHYPERLINK\([ \t]*"([^"\n]*)"[ \t]*[,;][ \t]*"([^"\n]*)"[ \t]*\)/gi,
      (whole, target, label) => removeTarget(target, config) ? label : whole)
    .replace(/\b(?:HYPERLINK|INCLUDEPICTURE|INCLUDETEXT)[ \t]+"([^"\n]*)"(?:[ \t]+\\[a-z](?:[ \t]+"[^"\n]*")?)*/gi,
      (whole, target) => removeTarget(target, config) ? '' : whole)
}

// Match whole tokens in one pass. In particular, a URL not selected for
// removal must shield its pathname and query string from file matching.
const web = /(?<![a-z\d_@.-])(?:(?!file:)[a-z][a-z\d+.-]{1,31}:\/\/|https?:|mailto:|tel:|\/\/)/
const absolute = /(?<![a-z\d_.-])(?:file:|[a-z]:[\\/]|\\\\|~[\\/]|\.{1,2}[\\/])|(?<![\p{L}\p{N}_.<%℃°:/\\-])\/(?=[\p{L}\p{N}_.~-])/
const relative = /(?<![\p{L}\p{N}_.:/\\-])[\p{L}\p{N}_.-]+[\\/]/
const body = /[^\s<>"'\x60，。；：、！？（）【】《》“”‘’]*/
const fileBody = /[^\s<>"'\x60，。；：、！？（）【】《》“”‘’,;]*/
const address = new RegExp(
  '(' + web.source + '|' + domain.source + ')' + body.source +
  '|(?:(' + absolute.source + ')|(' + relative.source + '))' + fileBody.source,
  'giu',
)

function punctuation(value) {
  // Keep sentence punctuation and unmatched closing brackets outside the
  // address, including the outer ')' of '(https://host/wiki/A_(B))'.
  let end = value.length
  const opened = { ')': '(', ']': '[', '}': '{' }
  const balance = {}
  while (end && /[.,;!?:)\]}]/.test(value[end - 1])) {
    const close = value[end - 1]
    const open = opened[close]
    if (open) {
      if (!(close in balance)) {
        balance[close] = 0
        for (const c of value) balance[close] += Number(c === close) - Number(c === open)
      }
      if (balance[close]-- <= 0) break
    }
    end--
  }
  return value.slice(end)
}

function plain(text, config) {
  text = text.replace(/<((?:[a-z][a-z\d+.-]*:|www\.)[^\s<>]*|[^\s<>@]+@[^\s<>@]+)>/gi,
    (whole, target) => removeTarget(target, config) ? '' : whole)
  if (config.paths) {
    // Quoted paths can contain spaces. Preserve the quotes in code.
    text = text.replace(/(["'“‘\x60])((?:[a-z]:[\\/]|file:|\\\\|\.{1,2}[\\/]|~?\/)[^"'”’\x60\n]*)(["'”’\x60])/gi,
      (whole, left, target, right) => target.startsWith('//') ? whole : left + right)
  }
  return text.replace(address, (whole, link, root, folder) => {
    if (link) {
      if (!config.links) return whole
      // A Chinese sentence may continue immediately after the hostname.
      const host = /^(?:(?:[a-z][a-z\d+.-]*:)?\/\/)?(?:[a-z\d-]+\.)+[a-z]{2,}(?::\d+)?(?=\p{Script=Han})/iu.exec(whole)
      return host ? whole.slice(host[0].length) : punctuation(whole.slice(link.length))
    }
    if (folder) {
      const start = folder.search(domain)
      if (start > 0) return config.links ? whole.slice(0, start) + punctuation(whole) : whole
    }
    if (!config.paths) return whole
    const tail = whole.slice((link || root || folder).length)
    if (folder) {
      // Avoid dates, fractions, units and ordinary slash-separated words.
      if (/^\d+\/\d|^[\p{Script=Han}/]+$/u.test(whole)) return whole
      if (!/[\\/]|\.[a-z\d]{1,12}(?:[?#:.)\]]|$)/i.test(tail) &&
          !folder.endsWith('\\') && !/^[a-z_-]{3,}\/[a-z_-]{3,}$/i.test(whole)) return whole
    }
    return punctuation(tail)
  })
}

export function cleanReferences(text, config) {
  if (!config.links && !config.paths) return text
  text = fields(text, config)
  text = markdown(text, config)
  text = html(text, config)
  text = text.replace(/\burl\([ \t]*["']?([^()"'\s][^()"'\n]*)["']?\)/gi,
    (whole, target) => removeTarget(target, config) ? '' : whole)
  return plain(text, config)
}
