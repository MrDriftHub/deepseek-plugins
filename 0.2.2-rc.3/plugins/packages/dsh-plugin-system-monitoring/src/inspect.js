import { diagnosticExcerpt, excerpt } from './evidence.js'
import { protectRaw } from './raw.js'

// Keep excerpts separate from field text, which only the detail endpoint reads.
export const positions = ['请求体', '工具参数', '工具结果', '错误信息', '响应正文']
const plainText = '普通文本'
export const kinds = ['SQL', 'Python 脚本', 'Shell 脚本', 'JavaScript', 'TypeScript', '其他代码', plainText]
export const sources = ['用户输入', '历史消息', '系统提示', '工具参数', '工具结果', '请求字段']
export const types = ['工具失败', '异常网页', '模型错误', '连接异常', '接口错误']
export const scopes = ['模型请求', '浏览器请求', '工具调用']
export const pages = ['原因未明', '登录页', '网关错误页']
export const day = time => Math.floor((time + 28800000) / 86400000)
export function lines(text) {
  const unique = new Set()
  for (const line of text.split(/\r\n?|\n/)) {
    const phrase = line.trim()
    if (phrase) unique.add(phrase)
  }
  return [...unique]
}
export const sizeLabel = bytes => bytes == null ? '未知' : bytes < 1024 ? '< 1 KB' :
  bytes < 16384 ? '1–16 KB' : bytes < 65536 ? '16–64 KB' : '≥ 64 KB'

export function classifyPage(mime, prefix) {
  if (mime !== 'text/html' && mime !== 'application/xhtml+xml' &&
      !/^\s*(?:<!doctype\s+html|<html\b|<head\b|<body\b)/i.test(prefix)) return ''
  if (/<input\b[^>]*\btype\s*=\s*["']?password\b/i.test(prefix)) return pages[1]
  if (/<(?:title|h1)\b[^>]*>[^<]*(?:bad gateway|gateway time-?out|service unavailable)/i.test(prefix)) return pages[2]
  return pages[0]
}

const sql = /\b(?:select\b[\s\S]{0,250}?\bfrom|insert\s+into|update\s+\S+\s+set|delete\s+from|create\s+(?:table|view)|group\s+by|alter\s+table)\b/i
const languages = new Map([
  ...['js','javascript','jsx','mjs','cjs','node','nodejs','node.js','es6'].map(name=>[name,'JavaScript']),
  ...['ts','typescript','tsx','mts','cts','ts-node'].map(name=>[name,'TypeScript']),
  ...['py','python','python3'].map(name=>[name,'Python 脚本']),
  ...['sh','shell','bash','zsh'].map(name=>[name,'Shell 脚本']),
  ['sql','SQL'],
])
const fences = /(?:\x60{3}|~{3})[ \t]*([\w.+-]{1,24})(?=\s|$)/g
// Prefer explicit TypeScript syntax over syntax shared with JavaScript.
const tsDeclaration = /\b(?:interface\s+[\w$]+(?:\s+extends\s+[\w$.]+)?\s*\{|type\s+[\w$]+\s*=|(?:let|const|var)\s+[\w$]+\s*:\s*[\w$]|(?:import|export)\s+type\b)/
const typedParameters = /(?:\bfunction\s+[\w$]+\s*|=\s*)\([^()\n]{0,160}\w\??:\s*[\w$]/
const jsDeclaration = /\b(?:const|let|var)\s+(?:[\w$]+|\{[^}\n]{1,160}\}|\[[^\]\n]{1,160}\])\s*=|\bfunction(?:\s+[\w$]+)?\s*\(|(?:\)|\b\w+)\s*=>/
const jsModule = /\bexport\s+(?:default\b|\{)|\bimport\s*(?:[\w$*{][^;]{0,256}?\bfrom\s*)?["']|\b(?:module\.exports|exports\.[\w$]+)\s*=/
const jsCall = /\b(?:console\.(?:log|info|debug|warn|error|table)|document\.(?:querySelector(?:All)?|getElementById|createElement)|alert|fetch|setTimeout|setInterval|require|import)\s*\(|\bawait\s+[\w$.]+\s*\(/
const nodeCommand = /(?:^|[;&|])[ \t]*(?:[\w./-]+\/)?node(?:js)?[ \t]+(-\S*|[^\s;|&]+\.[cm]?[jt]sx?\b)/m
const tsCommand = /(?:^|[;&|])[ \t]*(?:npx[ \t]+)?(?:tsx|ts-node)[ \t]+\S/m
const shebang = /^#![^\n]{0,96}?[ /](nodejs|node|tsx|ts-node|python3?|(?:ba|z)?sh)(?=\s|$)/m

// Only use declared languages and filenames to label the corresponding code field.
// These hints never form part of the recorded path or fragment.
function codeHint(input, key, tool) {
  if (!['code','script','content','old_string','new_string','text'].includes(key)) return
  if (key==='code' && (tool==='run_code' || tool==='cua_run_code')) return 'TypeScript'
  if (key==='script' && tool==='workflow') return 'JavaScript'
  const lang=input.language ?? input.lang
  if (typeof lang==='string' && lang.length<=24) {
    const kind=languages.get(lang.toLowerCase())
    if (kind) return kind
  }
  const file=input.file_path ?? input.path ?? input.filename
  if (typeof file==='string') {
    const extension=/\.([cm]?[jt]s|[jt]sx)$/i.exec(file.slice(-5))
    if (extension) return languages.get(extension[1].toLowerCase())
  }
}

export function kindOf(text, key, hint, all) {
  if (key==='sql') return 'SQL'
  if (hint) return hint
  // A message can contain several language-tagged blocks. Keep one field summary
  // but allow every declared language to match the event filter.
  let first
  for (const [,label] of text.matchAll(fences)) {
    const kind=languages.get(label.toLowerCase()) ?? '其他代码'
    if (!all) return kind
    all.add(kind)
    first ??= kind
  }
  if (first) return first
  if (/<script(?:[ \t]+(?:type=["'](?:text\/javascript|module)["']|lang=["']js["']))?\s*>/i.test(text)) return 'JavaScript'
  const interpreter=shebang.exec(text)
  if (interpreter) return languages.get(interpreter[1])
  if (tsCommand.test(text)) return 'TypeScript'
  const node=nodeCommand.exec(text)
  if (node) return /\.[cm]?tsx?$/i.test(node[1] ?? '') ? 'TypeScript' : 'JavaScript'
  if (/^[ \t]*(?:echo|printf|cd|ls|bash|sh)\s/m.test(text)) return 'Shell 脚本'
  if (/^[ \t]*(?:from\s+\S+\s+import |def\s+\w+\(|print\(|#![^\n]*python)/m.test(text)) return 'Python 脚本'
  if (tsDeclaration.test(text) || typedParameters.test(text)) return 'TypeScript'
  if (jsDeclaration.test(text) || jsModule.test(text) || jsCall.test(text)) return 'JavaScript'
  if (sql.test(text)) return 'SQL'
  if (/^[ \t]*import\s+\w+/m.test(text)) return 'Python 脚本'
  if (key==='command') return 'Shell 脚本'
  if (key==='code' || key==='script' || /(?:\x60{3}|~{3}|\b(?:function|const|let)\s+\w+)/.test(text)) return '其他代码'
  return plainText
}

// Keep only a vocabulary of language constructs. Unknown identifiers, literals,
// arbitrary text and user-supplied object keys must never become snippets.
const vocabulary = /\b(?:SELECT|FROM|WHERE|GROUP BY|ORDER BY|LIMIT|JOIN|UPDATE|SET|DELETE|INSERT INTO|VALUES|CREATE TABLE|import|def|return|print|echo|printf|function|const)\b/gi
const allowed = new Set(['sql','text','query','prompt','command','code','script','content','input','arguments',
  'messages','request','payload','args','data','value','action','statement','cmd','body','message','params','parameters','question'])
export const privateKey = /password|passwd|passphrase|secret|authorization|authentication|cookie|token|credential|base64|headers?|(?:access|private|api|signing|client|auth|session|ssh).?key|session.?id|user.?name|(?:^|[._-])(?:pass|pwd|auth|sid|psk|signature)$|^(?:key|session|userId|accountId|system|systemPrompt)$|密码|密钥|令牌|口令|凭据|验证码/i
const argumentName=/^[a-zA-Z_][a-zA-Z_]{0,47}$/
export const maxEvidence = 12
export const maxRawFields = 16
export const rawLimit = 64 * 1024

// Distinguish JSON containers from ordinary text such as "[SQL] ..." or a script.
export const structured = text => /^\s*(?:\{\s*["}]|\[\s*(?:["\[\]{}\d-]|true\b|false\b|null\b))/.test(text)

export function browserPath(path) {
  return /^(?:request|error|response)(?:\.[a-z*]+|\[\d{1,6}\])*$/.test(path) &&
    path.split(/[.\[]/).slice(1).every(part => part==='*' || allowed.has(part) || /^\d+\]$/.test(part))
}

export function inspector(rules, length = 0) {
  const hits = new Set(), matches = new Set(), contents = new Set(), origins = new Set(), fields = []
  let remaining = 256 * 1024, jsonBudget = remaining, nodes = 4096, limited = false
  const patterns = positions.map(p => rules.flatMap((g, index) => g.enabled && g.scope.includes(p)
    ? [[index, g.words]] : []))
  // The keyword scanner keeps matches and diagnostic errors only. The failure
  // request is collected separately and must not produce additional hits.
  const samples = new Map()
  let clipped = false, errorField
  function match(value, position, source, path, visible=true, truncated=false) {
    if (!value) return
    if (position===3 && !errorField) errorField={value,position,source,path,truncated}
    for (const [i, words] of patterns[position]) {
      for (const [word,phrase] of words.entries()) {
        const offset=value.indexOf(phrase)
        if (offset<0) continue
        hits.add(i)
        matches.add(position)
        const key=[i,word,source,path].join(':')
        if (samples.get(key)?.position===position) continue
        if (!samples.has(key) && samples.size>=maxEvidence) { clipped=true; break }
        // An embedded tool argument can match both request and tool scopes.
        // Show its more specific position once, while keeping both counters.
        samples.set(key,{group:i,word,position,source,path,value:visible?value:'',offset,truncated})
      }
    }
  }
  function originals(failed,mapped) {
    const raw=[], seen=new Set()
    let budget=rawLimit
    const fields=[...samples.values()]
    if (failed && errorField && !fields.some(f=>f.position===3)) fields.unshift(errorField)
    if (mapped) fields.push(mapped)
    for (const field of fields) {
      if (!field?.value || seen.has(field.path)) continue
      if (!budget || raw.length===maxRawFields) {clipped=true;break}
      seen.add(field.path)
      const {source,path,position,value,offset=0}=field
      const safe=protectRaw(value)
      if (!safe) continue
      const truncated=field.truncated || safe.length>budget
      let start=safe.length>budget ? Math.max(0,Math.min(safe.length-budget,offset-Math.floor(budget/3))) : 0
      if (start && /[\udc00-\udfff]/.test(safe[start])) start++
      const text=safe.slice(start,start+budget).replace(/[\ud800-\udbff]$/,'')
      if (text) raw.push({source,path,position,text,...(truncated && {truncated:true})})
      budget-=text.length
    }
    return raw
  }
  function evidence(failed,captureRaw,mapped) {
    const items=[]
    for (const {value,offset,truncated,...item} of samples.values()) {
      const phrase=rules[item.group].words[item.word]
      items.push({...item,...excerpt(value,offset,phrase)})
    }
    if (failed && errorField && !items.some(item=>item.position===3)) {
      const {value,position,source,path}=errorField
      const part=diagnosticExcerpt(value)
      if (part) items.push({group:-1,word:-1,position,source,path,...part})
    }
    const raw=captureRaw ? originals(failed,mapped) : []
    return {evidence:items,evidenceLimited:clipped,...(raw.length && {raw})}
  }
  function walk(value, source, path, key, depth, position, tool, hint, classifyOnly) {
    if (value == null || privateKey.test(key)) return
    if (--nodes < 0 || remaining <= 0 || depth > 12) { limited = true; return }
    // A serialized request or tool result may itself contain multiple messages.
    // Inspect its leaves, never store the entire JSON envelope on a match.
    if (typeof value==='string' && structured(value)) {
      if (value.length>jsonBudget) { limited=true; return }
      jsonBudget-=value.length
      try { value=JSON.parse(value) }
      catch { limited=true; return }
    }
    if (typeof value === 'object') {
      if (value.type === 'file' || value.type === 'image') return
      for (const k in value) {
        if (!Object.hasOwn(value, k) || ['id','role','type','name','sessionId','rpcId','toolCallId','model','provider'].includes(k)) continue
        if (nodes <= 0 || remaining <= 0) { limited = true; break }
        const known=allowed.has(k) || (source==='工具参数' && argumentName.test(k))
        const suffix = Array.isArray(value) ? '[' + Number(k) + ']' : known ? '.' + k : '.*'
        const child = value[k]
        const hintForField = source === '工具参数' && typeof child === 'string' ? codeHint(value,k,tool) : undefined
        walk(child, source, path + suffix, k, depth + 1, position, undefined, hintForField, classifyOnly)
      }
    } else if (typeof value === 'string' && value) {
      if (value.length > remaining) limited = true
      const text = value.slice(0, remaining)
      remaining -= text.length
      const location=path.slice(0,180)
      const visible=source!=='系统提示' && !path.includes('.*')
      const truncated=text.length!==value.length
      if (!classifyOnly) {
        match(text,position,source,location,visible,truncated)
        if (position === 0 && source === '工具参数') match(text,1,source,location,visible,truncated)
        if (position === 0 && source === '工具结果') match(text,2,source,location,visible,truncated)
      }
      if (position > 1) return
      const kind = kindOf(text, key, hint, contents)
      origins.add(source)
      contents.add(kind)
      const field = { path: path.slice(0, 180), kind, length: value.length }
      if (length && kind !== plainText) {
        const tokens = text.match(vocabulary)?.slice(0, 24)
        if (tokens) field.fragment = (tokens.join(' … ') + ' …').slice(0, length)
      }
      if (fields.length < 5) fields.push(field)
      else if (kind !== plainText) {
        const replace = fields.findIndex(f => f.kind === plainText)
        if (replace >= 0) fields[replace] = field
      }
    }
  }
  return {
    inspect(value, source, path, position = 0, tool = '', classifyOnly = false) {
      walk(value,source,path,'',0,position,tool,undefined,classifyOnly)
    },
    // Stream blocks are matched after decoding, so a literal can span multiple deltas.
    response(text,truncated=false) {
      if (structured(text)) {
        if (truncated || text.length>32768) { limited=true; return }
        walk(text,positions[4],'response','',0,4)
      } else match(text.slice(0,32768),4,positions[4],'response',true,truncated || text.length>32768)
    },
    error(text) {
      if (typeof text!=='string') return
      if (structured(text)) {
        if (text.length>8192) { limited=true; return }
        try {
          const body=JSON.parse(text)
          text=body?.result?.error?.message ?? body?.error?.message ?? body?.message ?? body?.error
        } catch { limited=true; return }
        if (typeof text!=='string' || structured(text)) return
      }
      match(text.slice(0,8192),3,positions[3],'error',true,text.length>8192)
    },
    /** @param {{source:string,path:string,position:number,value:string}} [mapped] */
    result(capture=false,failed=false,captureRaw=false,mapped) {
      return { hits: [...hits].sort((a,b) => a-b), matches: [...matches].sort(), kinds: [...contents].sort(),
        sources: [...origins].sort(), fields, limited,
        ...(capture && (hits.size || failed || mapped) ? evidence(failed,captureRaw,mapped) : {}) }
    },
  }
}
export const dimensions = ['工具','关键词','监测范围','请求体内容','内容来源','模型','请求链路','HTTP 状态','异常网页','请求体大小','错误码','检测位置']
export function facet(r, dimension) {
  switch (dimension) {
    case '工具': return r.flow === '工具调用' ? [r.name] : []
    case '关键词': return r.groups
    case '监测范围': return [r.flow]
    case '请求体内容': return r.kinds
    case '内容来源': return r.sources
    case '模型': return r.flow === '模型请求' ? [r.name] : []
    case '请求链路': return [r.flow === '模型请求' ? 'DSH → 模型 API' : r.flow === '工具调用' ? 'DSH → 工具' : '浏览器 → DSH']
    case 'HTTP 状态': return r.status ? [String(r.status)] : []
    case '异常网页': return r.page ? [r.page] : []
    case '请求体大小': return [r.size]
    case '错误码': return r.code ? [r.code] : []
    case '检测位置': return r.positions
    default: return []
  }
}
