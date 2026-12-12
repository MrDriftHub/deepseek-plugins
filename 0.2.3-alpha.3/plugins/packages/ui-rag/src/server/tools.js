import { defineTool } from '@deepseek-ai/dsh-tools'
import { requireValue } from './state.js'
import { characters, observe } from './events.js'
import { resolveScope } from './search/scope.js'
import { citation } from './preview/links.js'
import { fileMetadata } from './session-files.js'

const output = {
  schema: { type: 'json' },
  presentationMeta: fileMetadata,
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
}

function toolSession(active, service, exec) {
  const session = exec.agent?.session?.id
  const identify = () => {
    const ownership = active.get('platform.sessionOwnership.v1')
    const id = session && ownership?.version === 1 && ownership.accountOfSession(session)
    const identity = id && active.get('userAuth')?.authorizeUser(id, 'system.self.access')
    requireValue(identity?.user?.id === id && !!id, 403, '会话没有可用的知识库身份')
    return { id, name: identity.user.displayName || identity.user.username }
  }
  const actor = identify()
  const check = () => requireValue(identify().id === actor.id, 403, '会话权限已变更')
  return { actor, check, signal: AbortSignal.any([service.signal, exec.signal]) }
}
export function searchTool(active, service) {
  return defineTool({
    name: 'rag_search',
    description:
      '检索当前账号启用的知识库。text 是命中片段，context 存在时提供所在父块的上下文。回答中用 [文件名](url) 引用命中原文，path 可交给 rag_read 续读。省略 query 可列出库名、简介和 ID。',
    parameters: {
      query: { type: 'string', description: '待查问题或关键词' },
      libraryId: { type: 'string', description: '指定单个已启用知识库的 ID' },
      libraryIds: { type: 'array', items: { type: 'string' }, description: '指定一个或多个已启用知识库的 ID，与 libraryId 互斥。均省略时检索全部已启用库' },
    },
    output,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { actor, check, signal } = toolSession(active, service, exec)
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
      const result = await service.search(actor, args, check, signal, undefined, true, { source: 'tool' })
      for (const hit of result.results) {
        const url = citation(active, hit.path, hit.page, service.webOrigin)
        if (url) hit.url = url
      }
      return result
    },
  })
}
export function readTool(active, service) {
  return defineTool({
    name: 'rag_read',
    description: '读取知识库文档的纯文本正文；有后续内容时返回 nextOffset。',
    parameters: {
      path: { type: 'string', required: true, description: 'rag_search 返回的 .rag 文件路径' },
      page: { type: 'integer', description: '可选，只读 PDF 的指定页，从 1 开始' },
      offset: { type: 'integer', description: '续读时传入上次的 nextOffset，其他参数保持一致' },
    },
    output,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      return observe(service, 'read', 'tool', exec.signal, async metrics => {
        metrics.stage = 'authorize'
        const { actor, check, signal } = toolSession(active, service, exec)
        metrics.stage = 'read'
        const result = await service.readReference(actor, args, check, signal)
        const doc = service.documentByPath(actor, result.path)
        metrics.libraryId = doc.libraryId
        metrics.documentId = doc.id
        metrics.characters = characters(result.text)
        metrics.hasMore = result.nextOffset !== undefined
        const url = citation(active, result.path, args.page, service.webOrigin)
        return url ? { ...result, url } : result
      })
    },
  })
}
