import { origins } from './taxonomy.js'

const canceled = /^(?:ABORTED|ABORTERROR|REQUEST_ABORTED|ABORTED_BEFORE_DISPATCH|CANCELLED|CANCELED|USER_ABORT|USER_CANCELLED)$/
const denied = /DENIED|FORBIDDEN|UNAUTHORIZED|UNAUTHENTICATED|POLICY_BLOCK/
const invalid = /^(?:INVALID_ARGUMENTS?|INVALID_INPUT|VALIDATION_ERROR|BAD_REQUEST|INVALID_PARAMS|BAD_ARGS)$/
const timeout = /TIMEOUT|TIMEDOUT|TIMED_OUT|DEADLINE_EXCEEDED/
const network = /NETWORK|CONNECTION|ECONN|ENOTFOUND|EAI_AGAIN|EPIPE|ENETUNREACH|TRANSPORT|SOCKET|DISCONNECT|^08[A-Z0-9]{3}$/

export function originOf(input) {
  if (Object.hasOwn(origins,input.origin)) return input.origin
  const action=input.action
  if (action==='agent.model') return 'model'
  if (action==='agent.tool') return 'tools'
  if (action.startsWith('database.')) return 'database'
  if (action.startsWith('ssh.')) return 'ssh'
  if (action.startsWith('schedule.')) return 'background'
  if (action.startsWith('server.')) return 'server'
  return 'plugin'
}

function categoryOf(origin,code,status,page,reason) {
  if (page) return '异常网页'
  if (reason==='timeout') return '超时异常'
  if (status===429 || /RATE_LIMIT|TOO_MANY_REQUESTS/.test(code)) return '限流异常'
  if (network.test(code)) return '连接异常'
  if (/INVALID_JSON|INVALID_RESPONSE|PROTOCOL_ERROR|BAD_RESPONSE/.test(code)) return '响应异常'
  if (/CONFIG|MISSING_DEPENDENCY|MISSING_KEY/.test(code)) return '配置异常'
  if (/ENOMEM|ENOSPC|POOL_EXHAUSTED|OUT_OF_MEMORY|RESOURCE_EXHAUSTED|^53[0-9A-Z]{3}$/.test(code)) return '资源异常'
  if (origin==='database' || /^SQL/.test(code)) return '数据库异常'
  if (status>=500 || (status===404 && origin==='web')) return '服务异常'
  if (origin==='model') return '模型异常'
  if (origin==='tools') return '工具异常'
  if (origin==='web') return '响应异常'
  if (origin==='server' || origin==='plugin' || origin==='background') return '内部异常'
  return '未知异常'
}

// Operational health and the result of an audited action are independent.
export function classify(input) {
  const origin=originOf(input)
  const status=input.status || 0, action=input.action
  const value=input.code || input.error?.code || input.details?.code ||
    input.responseData?.code || input.responseData?.error?.code || (input.outcome!=='success' && input.details?.reason) ||
    (typeof input.error==='string' && /^[A-Z][A-Z_]{2,62}$/.test(input.error) ? input.error : undefined)
  const code=typeof value==='string' && /^[A-Za-z0-9_]{2,64}$/.test(value) ? value.toUpperCase() : ''
  const upstream=origin==='model' || origin==='database' && input.responseData?.submitted
  // The session grant succeeded. A storage permission error is a failed write.
  const uploadWrite=action==='session.attachment.upload' && input.details?.reason==='ATTACHMENT_WRITE_FAILED'
  const deniedRequest=input.outcome==='deny' || (!upstream && !uploadWrite && denied.test(code)) ||
    (!upstream && (status===401 || status===403))
  const aborted=input.cancelled || canceled.test(code) || status===499 ||
    ['aborted','cancelled'].includes(input.details?.reason)
  const failed=input.outcome==='failure' || status>=400 || !!input.page
  let endReason='success'
  if (input.page) endReason='failure'
  else if (status===429 || /RATE_LIMIT/.test(code)) endReason='failure'
  else if (failed && (timeout.test(code) || [408,504].includes(status))) endReason='timeout'
  else if (aborted) endReason='cancelled'
  else if (deniedRequest) endReason='denied'
  else if (code==='STREAM_INTERRUPTED' || input.details?.reason==='interrupted') endReason='interrupted'
  else if (failed && (invalid.test(code) || (!upstream && (origin!=='web' || status!==404) &&
      [400,404,405,409,412,413,415,422].includes(status)) ||
    (action==='auth.login' && ['INVALID_CREDENTIALS','INVALID_PASSWORD'].includes(code)) || input.validation===true)) endReason='validation'
  else if (failed) endReason='failure'
  const category=['timeout','interrupted','failure'].includes(endReason)
    ? categoryOf(origin,code,status,input.page,endReason) : ''
  const severity=category ? (input.serviceUnavailable===true || code==='AUTH_UNAVAILABLE' ? '严重' : input.degraded===true ? '警告' : '错误') : undefined
  return {origin,code,category,severity,endReason}
}
