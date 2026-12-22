import { defineTool } from '@deepseek-ai/dsh-tools'
import { requireValue } from '../contracts/state.js'
import { scope, tracked } from './audit.js'
import { observe } from './events.js'
import { resolveScope } from '../search/scope.js'
import { citation } from '../preview/links.js'
import { fileMetadata } from '../documents/session-files.js'

const output = {
  schema: { type: 'json' },
  presentationMeta: fileMetadata,
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
}

function sessionActor(active, session) {
  const ownership = active.get('platform.sessionOwnership')
  const id = session && typeof ownership?.accountOfSession === 'function' && ownership.accountOfSession(session)
  const identity = id && active.get('userAuth')?.authorizeUser(id, 'system.self.access')
  if (!id || identity?.user?.id !== id) return
  return { id, name: identity.user.displayName || identity.user.username }
}

function hasEnabledLibrary(active, service, session) {
  if (!session || service.signal.aborted) return false
  try {
    const actor = sessionActor(active, session)
    return !!actor && service.list(actor, false).some(lib => lib.enabled && !lib.closing && !lib.deleting)
  } catch {
    // An unavailable account service must not interrupt non-RAG conversations.
    return false
  }
}

const promptSection = 'ui-rag:instructions'

// DSH registers guidance as a literal system section for visible tools, including
// PTC bindings. Only supply its content for sessions with access to a library.
export function registerPrompt(active, service) {
  active.on('system-prompt/assemble', (assembly, context, next) => {
    const section = assembly.sections.find(item => item.name === promptSection)
    if (section?.text && !hasEnabledLibrary(active, service, context.session?.id)) section.text = ''
    return next()
  })
}

function toolSession(active, service, exec) {
  const session = exec.agent?.session?.id
  const identify = () => {
    const actor = sessionActor(active, session)
    requireValue(actor, 403, '会话没有可用的知识库身份')
    return actor
  }
  const actor = identify()
  const check = () => requireValue(identify().id === actor.id, 403, '会话权限已变更')
  return { actor, check, signal: AbortSignal.any([service.signal, exec.signal]) }
}
function toolAudit(service, actor, exec) {
  return {
    ...scope(service, actor, 'Tool', { sessionId: exec.agent?.session?.id, callId: exec.callId, rootCallId: exec.rootCallId }),
    toolToken: exec.token,
  }
}

export function searchTool(active, service) {
  return defineTool({
    name: 'rag_search',
    guidance: {
      section: promptSection,
      order: 'TOOL_WEB_SEARCH',
      text: () => service.repo.settings.get().prompt?.text ?? '',
    },
    description:
      '检索当前账号启用的知识库。text 为命中片段，context 为可选父块。chunkIndex 从 1 开始，otherChunks、otherCharacters 为当前块以外的块数和字符数。用 path 与全文行号 startLine、endLine 调用 rag_read 扩读。回答中用 [文件名](url) 引用原文。省略 query 可列出库名、简介和 ID。',
    parameters: {
      query: { type: 'string', description: '待查问题或关键词' },
      libraryId: { type: 'string', description: '指定单个已启用知识库的 ID' },
      libraryIds: { type: 'array', items: { type: 'string' }, description: '指定一个或多个已启用知识库的 ID，与 libraryId 互斥。均省略时检索全部已启用库' },
    },
    output,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { actor, check, signal } = toolSession(active, service, exec)
      const context = toolAudit(service, actor, exec)
      return tracked(context, 'search', '知识库', args.libraryId, args, async () => {
        if (!args.query) {
          const ids = new Set((await resolveScope(service, actor, args)).libraryIds)
          check()
          signal.throwIfAborted()
          return {
            libraries: service
              .list(actor)
              .filter(l => l.enabled && !l.closing && !l.deleting && ids.has(l.id))
              .map((l) => ({ id: l.id, name: l.name, description: l.description })),
          }
        }
        const result = await service.search(actor, args, check, signal, undefined, true, { source: 'tool', details: context.details, toolToken: context.toolToken })
        for (const hit of result.results) {
          const url = citation(active, hit.path, hit.page, service.webOrigin)
          if (url) hit.url = url
        }
        return result
      })
    },
  })
}
export function readTool(active, service) {
  return defineTool({
    name: 'rag_read',
    description: '读取知识库解析正文。可按 rag_search 的全文行号取上下文，返回实际行区间、linesRead、remainingLines 和字符数。达到上限时用 nextOffset 续读，长行可能分次返回。',
    parameters: {
      path: { type: 'string', required: true, description: 'rag_search 返回的 .rag 文件路径' },
      page: { type: 'integer', description: '仅读 PDF 指定页，页码从 1 开始。指定后按页内行号读取；使用检索返回的全文行号时请省略 page' },
      startLine: { type: 'integer', description: '起始行，从 1 开始，默认首行' },
      endLine: { type: 'integer', description: '终止行，包含该行，默认末行' },
      offset: { type: 'integer', description: '续读时传入上次的 nextOffset，其他参数保持一致' },
    },
    output,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      return observe(service, 'read', 'tool', exec.signal, async metrics => {
        metrics.stage = 'authorize'
        const { actor, check, signal } = toolSession(active, service, exec)
        metrics.stage = 'read'
        const context = toolAudit(service, actor, exec)
        return tracked(context, 'read', '文档', args.path, args, async () => {
          const result = await service.readReference(actor, args, check, signal)
          const doc = service.documentByPath(actor, result.path)
          metrics.libraryId = doc.libraryId
          metrics.documentId = doc.id
          metrics.characters = result.charactersRead
          metrics.hasMore = result.nextOffset !== undefined
          const url = citation(active, result.path, args.page, service.webOrigin)
          return url ? { ...result, url } : result
        })
      })
    },
  })
}
