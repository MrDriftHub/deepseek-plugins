/** Only model-visible text blocks and explicitly selected facts cross this boundary.
 * Never serialize a raw event, prompt, provider replay state, reasoning, attachment or error stack. */
const secret = /^(?:(?:api|private|secret|access)[_-]?key|(?:access|refresh|id|auth|bearer|session|csrf)[_-]?token|token|pass(?:word|wd)?|cookie|set-cookie|authorization|proxy-authorization|client[_-]?secret|secret|credential|connectionstring|dsn)$/i
const mask = '[已隐藏]'
export function redact(text) {
  if (typeof text !== 'string') return ''
  return text
    .replace(/-----BEGIN [^\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\r\n]*PRIVATE KEY-----|$)/g,mask)
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9+/._=~-]+/gi,mask)
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[\w.-]{8,}/g,mask)
    .replace(/(\b\w{1,24}:\/\/)[^\s/:@]+:[^\s/@]*@/g, '$1'+mask+'@')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,mask)
    .replace(/((?:password|passwd|api[_-]?key|secret|token|cookie|authorization|密钥|密码)["']?\s*[:=：]\s*)(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\n\r&]+)/gi,'$1'+mask)
}

function parameters(value) {
  if (value == null) return ''
  try {
    const object=typeof value==='string'?JSON.parse(value):value
    return redact(JSON.stringify(object,(key,item)=>secret.test(key)?mask:item,2))
  } catch {
    return redact(value)
  }
}

function content(blocks) {
  if (!Array.isArray(blocks)) return ''
  return redact(blocks.flatMap(block=>{
    if (block?.type==='text' && typeof block.text==='string') return [block.text]
    if (block?.type==='file') return ['[文件]']
    if (block?.type==='image') return ['[图片]']
    if (block?.type==='tool-call') return ['调用工具 '+redact(block.name)]
    return []
  }).join(''))
}

const labels={
  'turn/start':'开始对话轮次', 'turn/end':'结束对话轮次', 'step/start':'步骤开始', 'step/end':'步骤结束',
  'session/title':'聊天标题', 'user/message':'用户', 'assistant/message':'助手', 'assistant/attempt':'模型尝试',
  'developer/message':'开发者上下文', 'system/message':'系统提示词', 'request/context':'请求上下文',
  'model/selection':'选择模型', 'request/header':'模型请求', 'llm/retry':'模型重试', 'llm/retry-started':'开始重试',
  'tool/call':'调用工具','tool/result':'工具结果','tool/ptc-dispatch-start':'调用子工具','tool/ptc-dispatch':'子工具结果',
  'command/run':'执行命令','command/done':'命令结束','approval/asked':'申请批准','approval/decided':'审批结果',
  'compaction/start':'开始压缩','compaction/end':'压缩结束','compaction/summary':'压缩摘要','compaction/prune':'整理上下文',
  'agent-preset/selected':'选择助手','permission/preset':'权限预设','sandbox/mode':'沙箱模式','plan/mode':'计划模式',
  'tool-workflow/run-start':'工作流开始','tool-workflow/run-end':'工作流结束',
  'tool-workflow/agent-start':'启动子任务','tool-workflow/agent-end':'子任务结束',
}
const safeNumber = n=>Number.isSafeInteger(n) && n>=0 ? n : undefined
const model = source => [source?.provider,source?.model].map(redact).filter(Boolean).join(' / ')
export function project({seq,event}) {
  const {time,type,data={}}=event
  const record={seq,time:safeNumber(time),type,label:Object.hasOwn(labels,type)?labels[type]:type,
    turn:safeNumber(data.turn), step:safeNumber(data.step)}
  const message=data.message
  switch (type) {
    case 'user/message':
      if (data.source?.kind==='user') record.text=content(data.content)
      else record.label='注入上下文'
      break
    case 'assistant/message':
      record.text=content(message?.content)
      record.model=model(message?.source)
      if (data.interrupted===true) record.result='中断'
      if (data.usage) {
        const u=data.usage
        record.usage={input:safeNumber(u.inputTokens),output:safeNumber(u.outputTokens),
          cacheRead:safeNumber(u.cacheReadTokens),cacheWrite:safeNumber(u.cacheWriteTokens)}
      }
      break
    case 'session/title': record.text=redact(data.title); break
    case 'model/selection': record.model=model(data); break
    case 'request/header': record.model=model(data.header?.config); break
    case 'tool/call':
    case 'tool/ptc-dispatch-start':
      record.tool=redact(data.name)
      record.callId=redact(data.callId??data.subCallId)
      record.text=parameters(data.arguments)
      break
    case 'tool/result':
    case 'tool/ptc-dispatch':
      record.tool=redact(data.name)
      record.callId=redact(message?.toolCallId??data.subCallId)
      record.result=(message?.isError||data.isError||data.error)?'失败':'成功'
      record.text=content(message?.content??data.content) || redact(data.error?.reason)
      break
    case 'command/run': record.text=redact(data.name); break
    case 'command/done': record.result=data.kind==='error'?'失败':'成功';break
    case 'turn/end':
      record.result=({completed:'完成',error:'失败',aborted:'已取消',interrupted:'中断',blocked:'已阻止',
        'max-tokens':'达到词元上限',forked:'已分支'})[data.reason?.kind]
      if (data.reason?.kind==='error') record.text=redact(data.reason.error?.message)
  }
  return record
}
