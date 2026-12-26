import { createHash, randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import { evidence } from './evidence.js'

const actions = {
  'database.persistence.read':'内部数据库读取',
  'gateway.interactions.failure':'网关交互中断','ssh.scope.open':'准备 SSH 执行环境',
  'ssh.connection.closed':'SSH 连接意外断开','schedule.restore':'恢复自动化任务',
  'auth.claim':'领取账号', 'access.read':'读取用户管理信息', 'access.request':'用户管理请求',
  'session.create':'创建会话', 'session.reuse':'复用会话', 'session.rename':'重命名会话',
  'session.prompt':'提交问题', 'session.attachment.upload':'上传会话附件', 'schedule.run':'执行自动化任务',
  'monitoring.audit.trace':'查看本轮问答', 'monitoring.audit.traceDownload':'下载本轮问答',
  'database.chart.render':'生成图表',
  'agent.subagent.start':'启动子智能体','agent.subagent.end':'子智能体结束',
  'prompt.enhance':'优化问题','prompt.suggest':'生成输入建议',
  'memory.recall':'自动召回记忆','memory.extract':'提取记忆建议','memory.compact':'压缩对话上下文','memory.merge':'生成记忆合并建议',
  'skills.list':'浏览技能商店','skills.personal.list':'查看个人技能','skills.preview':'查看商店技能',
  'skills.personal.preview':'查看个人技能内容','skills.use':'调用已安装技能','skills.request':'技能请求',
  'models.read':'查看模型配置','models.list':'查看模型列表','models.describe':'查看模型能力',
  'models.discover':'发现可用模型','models.probe':'测试模型连通性','models.request':'模型请求',
  'rag.search':'检索知识库','rag.read':'读取知识库正文','rag.chunks.read':'读取知识库片段',
  'rag.document.preview':'预览文档','rag.settings.read':'查看知识库设置','rag.settings.test':'测试知识库设置',
  'rag.embedding':'文本向量化','rag.rerank':'片段重排','rag.index':'建立文档索引','rag.import.process':'处理导入任务',
  'evaluation.questions':'查看测评数据集','evaluation.tasks':'查看测评任务','evaluation.report':'查看测评报告',
  'evaluation.detail':'查看测评明细','evaluation.reviewGeneration':'查看出题结果','evaluation.model':'调用出题模型',
  'evaluation.generation.finish':'结束出题任务','evaluation.run.question':'执行测评问题','evaluation.run.finish':'结束测评任务',
  'agent.model':'调用模型', 'agent.tool':'调用工具',
  'database.query.read':'执行数据库查询', 'database.query':'提交数据库请求',
  'database.connection.test':'测试数据库连接', 'database.connection.list':'查看数据库连接',
  'database.schema.read':'读取数据库结构', 'database.preview':'预览数据', 'database.prompt.read':'读取数据库提示词',
  'monitoring.audit.list':'查看审计列表', 'monitoring.audit.detail':'查看审计详情',
  'monitoring.trajectory.search':'搜索聊天线程', 'server.audit.gap':'审计写入缺失',
  'server.http.denied':'请求被拒绝', 'server.http.invalid':'请求失败',
  'auth.login':'登录', 'auth.logout':'退出登录', 'auth.register':'注册账号', 'auth.password':'修改密码',
  'auth.request':'认证请求', 'auth.account.reset-credential':'重置登录凭据', 'auth.account.manage':'管理账号',
  'auth.account.approve':'批准账号', 'auth.account.reject':'拒绝账号', 'auth.account.enable':'启用账号',
  'auth.account.disable':'停用账号', 'auth.account.delete':'删除账号', 'auth.account.reset':'重置账号',
  'auth.account.role':'变更账号角色', 'auth.account.authorize':'授权账号', 'auth.account.revoke':'撤销账号授权',
  'auth.account.modify':'修改账号', 'auth.account.bootstrap':'初始化账号', 'auth.account.features':'变更账号功能',
  'access.member.approve':'批准成员', 'access.member.cancel':'取消成员资格', 'access.member.reset':'重置成员账号',
  'access.member.enable':'启用成员', 'access.member.disable':'停用成员',
  'access.org.create':'创建组织', 'access.org.edit':'修改组织', 'access.org.delete':'删除组织',
  'access.org.members':'变更组织成员', 'access.org.roles':'变更组织角色',
  'access.role.create':'创建角色', 'access.role.edit':'修改角色', 'access.role.delete':'删除角色',
  'access.role.permissions':'变更角色权限', 'monitoring.settings.edit':'修改监控配置',
  'monitoring.audit.export':'下载全部审计日志', 'monitoring.audit.download':'下载审计记录',
  'monitoring.audit.error':'下载错误日志', 'monitoring.trajectory.export':'导出聊天轨迹',
  'monitoring.trajectory.list':'查看聊天线程', 'monitoring.trajectory.read':'查看聊天轨迹',
  'session.archive':'归档会话', 'session.unarchive':'取消归档会话', 'session.delete':'永久删除会话',
  'schedule.create':'创建自动化任务', 'schedule.edit':'修改自动化任务', 'schedule.delete':'删除自动化任务',
  'rag.library.create':'创建知识库', 'rag.library.edit':'修改知识库', 'rag.library.delete':'删除知识库',
  'rag.library.toggle':'切换知识库状态', 'rag.library.rebuild':'重建知识库索引',
  'rag.document.delete':'删除文档', 'rag.document.retry':'重试文档处理', 'rag.document.visibility':'变更文档可见范围',
  'rag.document.download':'下载原始文档', 'rag.import.create':'提交文档导入', 'rag.import.remove':'移除导入任务',
  'rag.import.retry':'重试导入任务', 'rag.import.up':'上移导入任务', 'rag.import.down':'下移导入任务',
  'rag.settings.edit':'修改知识库配置', 'rag.settings.retry':'重试向量模型切换', 'rag.settings.cancel':'取消向量模型切换',
  'evaluation.create':'创建测评问题', 'evaluation.edit':'修改测评问题', 'evaluation.remove':'删除测评问题',
  'evaluation.generate':'生成测评问题', 'evaluation.saveGenerated':'保存生成的测评问题',
  'evaluation.dismissGeneration':'丢弃生成的测评问题', 'evaluation.run':'启动测评任务',
  'evaluation.cancel':'取消测评任务', 'evaluation.removeRun':'删除测评任务',
  'memory.add':'添加记忆', 'memory.change':'修改记忆', 'memory.delete':'删除记忆', 'memory.approve':'采纳记忆建议',
  'memory.ignore':'忽略记忆建议', 'memory.organize':'整理记忆', 'memory.policy':'修改全站记忆策略',
  'memory.preferences':'修改记忆偏好', 'memory.conversation':'修改会话记忆模式', 'memory.settings':'修改记忆配置',
  'skills.publish':'发布技能', 'skills.remove':'移除已发布技能', 'skills.install':'安装技能',
  'skills.toggle':'切换技能状态',
  'skills.enable':'启用个人技能', 'skills.disable':'停用个人技能', 'skills.uninstall':'卸载个人技能',
  'models.save':'保存模型配置', 'models.delete':'删除模型', 'models.reveal':'查看模型密钥',
  'database.prompt.update':'修改数据库提示词', 'database.connection.create':'创建数据库连接',
  'database.connection.update':'修改数据库连接', 'database.connection.delete':'删除数据库连接',
  'database.query.write':'执行数据库写入',
  'prompt.ordinary':'修改普通对话提示词', 'prompt.workspace':'修改工作区提示词', 'prompt.settings':'修改问题优化配置',
  'server.http.error':'服务器请求异常', 'server.log.error':'服务器错误日志',
  'server.request.error':'请求处理异常',
}

function category(action) {
  if (/^database\.(query|schema|preview|chart|connection\.test)/.test(action)) return 'database'
  if (/^agent\.|^session\.(prompt|attachment\.upload)$|^prompt\.(enhance|suggest)$|^memory\.(recall|extract|compact)$|^skills\.use$/.test(action)) return 'conversation'
  if (/^server\./.test(action)) return 'server'
  if (/^(auth|account)\./.test(action)) return 'identity'
  if (/^(access|org|role)\./.test(action)) return 'access'
  if (action==='monitoring.audit.traceDownload' || /\b(export|download)\b/.test(action) || action==='monitoring.audit.error') return 'export'
  if (/\b(settings|config|policy|prompt|models?)\b/.test(action)) return 'configuration'
  return 'resource'
}

// Do not save forwarded addresses, URL parameters or arbitrary URL segments.
// Many plugin paths contain filesystem names and opaque capability tokens.
const routes = [
  '/auth/login','/auth/logout','/auth/register','/auth/claim','/auth/password','/auth/profile/v1',
  '/auth/manage/v1','/api/user-management','/api/ui-request-diagnostics','/api/ui-rag','/api/ui-skills',
  '/api/monitoring/audit','/api/monitoring/trajectory','/system/api/models/v1','/api/ui-rag-eval','/skills-market/v1',
  '/plugins/dsh-db/query','/plugins/dsh-db/connections','/plugins/dsh-db','/plugins/prompt','/plugins/memory/v1','/plugins/ui-chat/v1',
  '/session-deletion/v1','/api/session/uploadFileBinary',
  '/auth','/api','/plugins','/system',
]

export function requestInfo(req) {
  // Match the host router's canonical path, including dot segment handling.
  const path = typeof req.url==='string' ? URL.parse(req.url,'http://x')?.pathname ?? '' : ''
  const ip = req.socket?.remoteAddress
  return {
    requestId: randomUUID(),
    method: ['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(req.method) ? req.method : 'HTTP',
    path: routes.find(p => path===p || path.startsWith(p+'/')) || (path==='/' ? '/' : '/…'),
    ...(isIP(ip) && {ip}),
  }
}

function clean(value, limit=128) {
  if (typeof value!=='string') return
  const text=value.slice(0,limit).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim().toWellFormed()
  if (!text) return
  if (/(?:password|passwd|secret|cookie|authorization|credential|api[-_ ]?key|token|密码|口令|密钥)["']?\s*[:=：]|\b(?:bearer|basic)\s+|\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[\w.-]{8,}|:\/\/|eyJ[\w-]+\.[\w-]+\.|PRIVATE KEY/i.test(text)) return '[已隐藏]'
  return text
}

const fields = ['previousPermissions','previousDelegable','addedDelegable','removedDelegable',
  'previousRoleIds','addedRoleIds','removedRoleIds','reason','changedFields','workspaceId','sessionId','origin',
  'rootSessionId','parentSessionId','parentCallId','depth','agentName','provider','local','runId','taskId',
  'mode','trigger','turn','step','requestBytes','responseBytes','promptId','callId','rootCallId','callIds','inputCallIds','permissions','delegable','added','removed','roleIds','memberIds','revision','operation',
  'resource','format','count','authorizationVersion','status','code','durationMs']

function scalar(value) {
  if (typeof value==='boolean' || Number.isFinite(value)) return value
  return clean(value)
}

// Allow only declared metadata. Never serialize a caller's request, payload,
// arbitrary error properties, login credential or authentication session.
function metadata(input) {
  const values={}
  for (const name of fields) {
    const value=input.details?.[name] ?? input[name]
    const item=Array.isArray(value) ? value.slice(0,512).map(scalar).filter(v=>v!==undefined) : scalar(value)
    if (item!==undefined) values[name]=item
  }
  if (input.action.startsWith('database.') && typeof input.responseData?.submitted==='boolean') {
    values.submitted=input.responseData.submitted
    values.completed=input.responseData.completed===true
  }
  return Object.keys(values).length ? values : undefined
}

function errorInfo(error, status) {
  const name = typeof error?.name==='string' && /^[A-Za-z]{0,48}(Error|Exception)$/.test(error.name) ? error.name : 'Error'
  const code = /^[A-Z0-9_]{2,40}$/.test(error?.code) ? String(error.code) : undefined
  const text = typeof error==='string' ? error : error?.message
  // Untrusted diagnostics can carry secrets on a continuation line or in a path.
  const line = typeof text==='string' ? text.slice(0,1200).split(/[\r\n]/,1)[0] : ''
  const sensitive = /[{}<>=@\\]|(?:password|passwd|secret|cookie|authorization|credential|api[-_ ]?key|token|密码|密钥|签名|口令|prompt|Bearer|PRIVATE KEY)|\b(?:select|insert|update|delete|alter|drop|create|copy)\s|\/\S+|[A-Za-z0-9_-]{32,}/i
  const message = sensitive.test(line) ? '[已隐藏]' : clean(line,512)
  const frames = typeof error?.stack==='string' ? error.stack.slice(0,8192).split('\n').slice(1,13)
    .map(s => s.match(/^\s*at\s+.*[/\\]([\w.-]{1,100}\.[cm]?[jt]s:\d+:\d+)\)?$/)?.[1]).filter(Boolean) : []
  const position=Number.isSafeInteger(error?.position) && error.position>0 ? error.position : undefined
  return {name, code, position, message: message || (status ? 'HTTP '+status : undefined), ...(frames.length && {frames})}
}

export function event(input, request, identity) {
  if (typeof input?.action!=='string' || !/^[\w][\w./:-]{0,159}$/.test(input.action)) return
  const action=input.action
  const outcome=['success','failure','deny'].includes(input.outcome) ? input.outcome : 'failure'
  const actorId=clean(input.actorId) || clean(identity?.user?.id) || (request?'anonymous':'system')
  const actorType=['user','agent','system','anonymous','unknown'].includes(input.actorType) ? input.actorType :
    actorId==='anonymous' || actorId==='system' ? actorId : input.source==='Tool' ? 'agent' : 'user'
  const actorName=clean(input.actorName) ||
    (actorId===identity?.user?.id ? clean(identity.user.displayName || identity.user.username) : undefined)
  const requestId=request?.requestId || randomUUID()
  const details=metadata(input)
  // Only server-side producers with an exact account, session and RPC ID
  // can link records. Never merge on a reused tool ID, user text or time.
  const {sessionId,promptId,rootSessionId}=details??{}
  const root=rootSessionId ?? sessionId
  const linkable=input.attributed===true || action==='session.prompt' || action==='agent.model' ||
    action==='agent.tool' || action.startsWith('database.') || action==='memory.recall' || action==='memory.extract'
  const traceId=linkable && actorId!=='anonymous' && actorId!=='system' && actorId===input.actorId &&
    typeof sessionId==='string' && typeof promptId==='string' && typeof root==='string' &&
    sessionId===input.details?.sessionId && promptId===input.details?.promptId &&
    rootSessionId===input.details?.rootSessionId && (!rootSessionId || input.attributed===true) &&
    ![root,sessionId,promptId].includes('[已隐藏]')
    ? createHash('sha256').update(JSON.stringify([actorId,root,promptId])).digest('hex') : undefined
  const status=Number.isInteger(input.status) && input.status>=100 && input.status<=599 ? input.status : undefined
  return {
    ...request, at: Date.now(), requestId, action, label: Object.hasOwn(actions,action) ? actions[action] : action,
    category: category(action), outcome, actorId, actorName, actorType,
    targetId:clean(input.targetId), targetType:clean(input.targetType), targetName:clean(input.targetName),
    source:clean(input.source) || (request ? 'Web' : 'Server'), details, traceId,
    evidence:evidence(input,request,status,outcome),
    error:input.error || status>=400 ? errorInfo(input.error,status) : undefined,
  }
}
