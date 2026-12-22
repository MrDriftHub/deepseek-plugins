// Redact before cropping. Labels and delimiters outside the visible window can
// change whether it is safe to retain either side of a match.
const width=100
const mask='…'
const loneSurrogate=/[\ud800-\udfff]/u
const controls=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\\]/
const keyMaterial=/(?:begin|end)[ -]+[a-z0-9 -]{0,40}(?:key|certificate)\b|ssh-(?:rsa|ed25519)|base64|\b(?:sk|pk|ghp|gho|ghs|github_pat|xox[baprs])[-_]/i
const credentials=/authorization|bearer|passwd|password|passphrase|credential|secret|cookie|token|jwt|api[-_ ]?key|(?:access|private|auth|session|signing|client)[-_ ]?(?:key|id)|\b(?:basic|pwd|dsn|auth|pgpass|session)\b/i
const personal=/密码|口令|令牌|密钥|秘钥|凭据|证件|身份证|护照|社保|银行卡|姓名|手机|电话|邮箱|账号|帐号|账户|用户名|登录名|联系人|工号|住址|(?:用户|登录|地址)\s*(?:[=:]|为|是|\s+|[a-z])/i
const contact=/@|:\/\/|(?:[?&][^\s&=]{1,64}=)|%[a-f\d]{2}|\/(?:home|users)\/|(?:\b[a-f\d]{1,4}:){2,}|::[a-f\d]{1,4}\b/i
const account=/\b(?:login|account|user(?:[-_ ]?(?:name|id))?|owner|email|mobile|phone|uid|ssn)\b(?!\s*(?:=\s*…|,|\)|\b(?:from|where|join|like|in|as)\b))/i
const assignment=/(?:^|[\s;,({])[\w-]{1,64}\s*=\s*[^\s…]/

// A quoted value may include newlines, escaped SQL delimiters or the match itself.
function literalEnd(text,start,delimiter) {
  const endQuote=delimiter==='“'?'”':delimiter==='‘'?'’':delimiter
  let i=start+delimiter.length
  for (;;) {
    const next=text.indexOf(endQuote,i)
    if (next===-1) return text.length
    i=next+endQuote.length
    if (delimiter.length>1 || text[i]!==endQuote) return i
    i++
  }
}

export function excerpt(text,offset,phrase) {
  if (typeof text!=='string' || typeof phrase!=='string' || !text || !Number.isSafeInteger(offset) ||
      offset<0 || (!phrase && offset!==0) || !text.startsWith(phrase,offset) || loneSurrogate.test(phrase)) return null
  const end=offset+phrase.length
  // Never start inside an unknown literal in a large field. For errors without
  // a match only a small prefix and a lookahead for split secrets are read.
  if (end>65536) return null
  const sample=text.slice(0,end+width+128)
  const normalized=sample.normalize('NFKC')
  if (controls.test(normalized) || keyMaterial.test(normalized) || credentials.test(normalized) || personal.test(normalized)) return null

  let left=offset>width ? offset-width+1 : 0
  let right=text.length-end>width ? end+width-1 : text.length
  if (left && /[\udc00-\udfff]/.test(text[left])) left++
  if (right<text.length && /[\udc00-\udfff]/.test(text[right])) right--
  const token=/\x60{3}|--|#|\/\*|\$(?:[a-z_]\w{0,62})?\$|['"\x60“‘]|\w+(?:[.-]\w+)*|\p{N}+/giu
  let match,last=0,split=offset,from=left,to=right,clean=''
  while ((match=token.exec(sample))) {
    const [part]=match,start=match.index
    if (part==='\x60\x60\x60') continue
    if (part==='--' || part==='#') {
      const nl=sample.indexOf('\n',start)
      token.lastIndex=nl<0 ? sample.length : nl
    } else if (part==='/*') {
      const close=sample.indexOf('*/',start+2)
      token.lastIndex=close<0 ? sample.length : close+2
      if (sample.slice(start+2,token.lastIndex).includes('/*')) return null
    } else if (/^['"\x60“‘$]/.test(part)) {
      token.lastIndex=literalEnd(sample,start,part)
    } else if (part.length<24 && !/\p{N}/u.test(part)) continue

    const stop=token.lastIndex
    if (start<end && stop>offset) return null
    if (stop<=offset) split-=stop-start-1
    if (start<left) from-=Math.min(stop,left)-start-1
    if (start<right) to-=Math.min(stop,right)-start-1
    clean+=sample.slice(last,start)+mask
    last=stop
  }
  clean+=sample.slice(last)
  const visible=clean.normalize('NFKC').replaceAll('...','…')
  if (contact.test(visible) || account.test(visible) || assignment.test(visible) || /[a-z_+=/-]{24,}/i.test(visible)) return null
  const before=(left ? mask : '')+clean.slice(from,split)
  const after=clean.slice(split+phrase.length,to)+(right<text.length ? mask : '')
  if (loneSurrogate.test(before) || loneSurrogate.test(after)) return null
  return {before:whitelist(before),after:whitelist(after)}
}

// Treat both sides as one untrusted string so secrets spanning the submitted
// boundaries receive the same treatment as a locally inspected field.
export function sanitizeExcerpt(before,phrase,after) {
  if (typeof before!=='string' || typeof phrase!=='string' || typeof after!=='string' ||
      before.length>width || after.length>width || phrase.length>512) return null
  return excerpt(before+phrase+after,before.length,phrase)
}

// Outside a configured phrase, only diagnostic terms and SQL structure survive.
// This gate applies even to ordinary text that has no obvious sensitive label.
const terms=new Set((
  'sql select from where join inner outer left right on insert into update set delete create alter drop '+
  'table view index group order by limit offset having distinct as and or not null is like in values '+
  'count sum avg max min asc desc returning with union all between case when then else end '+
  'http https api get post put patch response request status error invalid syntax near at line column '+
  'timeout timed out gateway bad internal server service unavailable network connection refused failed '+
  'failure reset closed unexpected exception missing unknown unsupported required denied forbidden '+
  'not found permission access unauthorized rate exceeded quota pool database query constraint violation '+
  'tool call execution result model stream aborted cancelled parse malformed json parameter arguments '+
  'statement relation does exist duplicate primary foreign key unique index transaction rollback deadlock '+
  'blocked rejected blocked_request content moderation filter content_filter sensitive input output prompt '+
  'policy safety context length limit maximum too large long many requests overload overloaded exceeded '+
  'invalid_request_error context_length_exceeded content_policy_violation rate_limit_exceeded '+
  'econnreset econnrefused etimedout enotfound aborterror typeerror referenceerror syntaxerror sqlstate'
).split(' '))
const chinese=/错误|异常|失败|超时|请求|响应|服务器|服务|接口|调用|工具|模型|连接|拒绝|中断|无效|参数|查询|语法|数据库|权限|不足|限制|不可用|未找到|不存在|未授权|解析|返回|执行|取消|网络|网关|重置|敏感词|敏感|关键词|拦截|违规|风控|安全策略|内容审核|过滤|上下文|超过|长度|上限|频率|限流|配额/g

function whitelist(value) {
  return value.replace(/\w+|[\u3400-\u9fff]+|\s+|./gu,part=>{
    if (/^\s/u.test(part)) return ' '
    if (terms.has(part.toLowerCase()) || /^[(),.*=;:<>]$/.test(part)) return part
    let known='',last=0
    for (const match of part.matchAll(chinese)) {
      if (match.index>last) known+=mask
      known+=match[0]
      last=match.index+match[0].length
    }
    return last<part.length ? known+mask : known
  }).replace(/…(?:[ …]*…)?/g,mask)
}

export function diagnosticExcerpt(text) {
  const value=excerpt(text,0,'')
  if (!value || !/[a-z\u3400-\u9fff]/i.test(value.after)) return null
  return {before:'',after:value.after.trim()}
}
