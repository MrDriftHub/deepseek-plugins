// Preserve the original text, including whitespace, outside credential values.
// This is a credential filter, not anonymization of business data.
const limit=256*1024
const mask='***'
const invalid=/[\0\ud800-\udfff]/u
const privateKey=/-----\s*(?:begin|end)\b[ a-z0-9-]{0,48}private[ -]key/i
const sensitive=/(?:(?:password|passwd|pwd)(?:hash)?|passphrase|secret|credentials?|accesskey(?:id)?|(?:api|secret|private|signing|auth|ssh|client|session)key|sessionid|(?:access|auth|refresh|id|api|session|csrf|xsrf|private|personal|security|client|service|webhook|bot)token)$/
const standalone=/(^|[^\w-])(?:(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{35}|eyJ[\w-]{8,}\.[\w-]+\.[\w-]+)/g
const named=/(?:^|[._-])(?:pass|token|auth|pwd|sid|psk)$/i
const quote=/['"\x60]/

function skipSpace(text,i) {
  while (text[i]===' ' || text[i]==='\t') i++
  return i
}

// Quoted JSON and SQL can contain escaped delimiters and line breaks.
function quotedEnd(text,i,q) {
  while (i<text.length) {
    if (text[i]==='\\') { i+=2; continue }
    if (text[i]!==q) { i++; continue }
    if (text[i+1]!==q) return i
    i+=2
  }
  return -1
}

export function protectRaw(text) {
  return protect(text,limit)
}

// Audit snapshots have already crossed the application's business limits.
// Apply the same credential filter without the diagnostics sample budget.
export function protectAuditText(text) {
  return protect(text,Infinity)
}

function protect(text,limit) {
  if (typeof text!=='string' || text.length>limit || invalid.test(text) || privateKey.test(text)) return null
  const result=filter(text)
  if (result===text) return text
  // Reject ambiguous nested formats if removing one credential exposed another.
  return result!==null && result.length<=limit && filter(result)===result ? result : null
}

function filter(text) {
  // Strip URL userinfo, including usernames and passwords with an unescaped @.
  text=text.replace(/:\/\/[^\s/?#<>"\x60]+/g,authority=>{
    const at=authority.lastIndexOf('@')
    return at<0 ? authority : '://'+mask+authority.slice(at)
  }).replace(standalone,'$1'+mask)
  const fields=/identified[ \t]+by\b|[a-z_][\w.-]*|密码|口令|密钥|秘钥|令牌|凭据|验证码|授权码/gi
  let match,out='',last=0
  while ((match=fields.exec(text))) {
    const start=match.index
    const name=match[0].slice(-64).toLowerCase().replace(/[-_.]/g,'')
    const cookie=name==='cookie' || name==='setcookie' || name==='cookies'
    const header=name==='authorization' || name==='proxyauthorization' || name==='authentication'
    const scheme=name==='bearer' || /^identified[ \t]/.test(name)
    const param=text[start-1]==='?' || text[start-1]==='&'
    if (!cookie && !header && !scheme && !sensitive.test(name) && !/[\u3400-\u9fff]/.test(name) &&
        !named.test(match[0]) &&
        !(param && /^(?:key|sig|signature|xamzsignature|xgoogsignature)$/.test(name)) &&
        !(name==='key' && /(?:api|access|secret|private)[ \t]+$/i.test(text.slice(Math.max(0,start-24),start)))) continue
    let i=fields.lastIndex
    if (text[i]==='\\' && quote.test(text[i+1])) return null // Nested, escaped JSON.
    if (quote.test(text[i]) && text[i]===text[start-1]) i++
    const space=skipSpace(text,i)
    if (text[space]===':' && (text[space+1]===':' || text.slice(space,space+3)==='://')) continue
    const assigned=/[:=：]/.test(text[space]) || (/[为是]/.test(text[space]) && /[\u3400-\u9fff]/.test(name))
    if (assigned) {
      i=space+1
      if (text[space]===':' && text[i]==='=') i++
      else if (text[space]==='=') {
        if (text[i]==='>') i++
        else while (text[i]==='=') i++
      }
      i=skipSpace(text,i)
      if (text[space]===':') {
        const type=/^(?:string|str)[ \t]*=/i.exec(text.slice(i,i+64))
        if (type) i=skipSpace(text,i+type[0].length)
      }
    } else if (space>i && (scheme || text.slice(Math.max(0,start-2),start)==='--' ||
        (name==='password' && quote.test(text[space])))) i=space
    else continue
    if (i===text.length) continue
    if (/[\r\n{[\\]/.test(text[i])) return null
    const prefix=/^(?:bearer|basic|token)[ \t]+/i.exec(text.slice(i,i+64))
    if (prefix) i=skipSpace(text,i+prefix[0].length)
    if (/[en]/i.test(text[i]) && text[i+1]==="'") i++
    const q=quote.test(text[i]) ? text[i++] : ''
    let end=i
    if (q) {
      end=quotedEnd(text,i,q)
      if (end<0) return null
    } else {
      if (/^\$(?:[a-z_]\w{0,62})?\$/i.test(text.slice(i,i+65))) return null
      const wholeLine=!param && (cookie || (header && !prefix))
      const stop=wholeLine ? /[\r\n]/ : param ? /[&\s#'"\x60]/ : /[\s,;，；。'"\x60)\]}]/
      const enclosure=wholeLine && quote.test(text[start-1]) ? text[start-1] : null
      while (end<text.length && !stop.test(text[end]) && text[end]!==enclosure) {
        if (!wholeLine && text[end]==='&' && /^&[\w.%-]{1,64}=/.test(text.slice(end,end+66))) break
        if (!wholeLine && text[end]==='(') return null
        end++
      }
    }
    if (header && q) {
      const auth=/^(?:bearer|basic|token)[ \t]+/i.exec(text.slice(i,end))
      if (auth) i+=auth[0].length
    }
    if (end>i) {
      out+=text.slice(last,i)+mask
      last=end
    }
    fields.lastIndex=end+(q ? 1 : 0)
  }
  return out+text.slice(last)
}
