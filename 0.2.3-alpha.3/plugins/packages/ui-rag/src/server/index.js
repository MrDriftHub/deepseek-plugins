import { defineTool } from '@deepseek-ai/dsh-tools'
import { readFile } from 'node:fs/promises'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { openRepository, requireValue } from './state.js'
import { openOriginals, referenceId } from './originals.js'
import { createHandler } from './http.js'
import { KnowledgeBase } from './service.js'
import { Imports } from './imports.js'
import { citation } from './preview.js'
import { connectOriginals } from './remote-originals.js'

export const name = 'ui-rag'
export const inject = ['storageDomain', 'credentials', 'webServer']
const output = {
  schema: { type: 'json' },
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
      '检索当前账号启用的知识库。回答中用 [文件名](url) 引用命中原文，path 可交给 rag_read 续读。省略 query 可列出库名、简介和 ID。',
    parameters: {
      query: { type: 'string', description: '待查问题或关键词' },
      libraryId: { type: 'string', description: '可选，按知识库简介选择的 ID' },
    },
    output,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { actor, check, signal } = toolSession(active, service, exec)
      if (!args.query)
        return {
          libraries: service
            .list(actor)
            .filter((l) => l.enabled && !l.closing && !l.deleting)
            .map((l) => ({ id: l.id, name: l.name, description: l.description })),
        }
      const result = await service.search(actor, args, check, signal)
      for (const hit of result.results) {
        const url = citation(active, hit.id, hit.page, service.webOrigin)
        if (url) hit.url = url
      }
      return result
    },
  })
}
export function readTool(active, service) {
  return defineTool({
    name: 'rag_read',
    description: '读取知识库原件的正文和位置；有后续内容时返回 nextOffset。',
    parameters: {
      path: { type: 'string', required: true, description: 'rag_search 返回的 .rag 文件路径' },
      page: { type: 'integer', description: '可选，只读 PDF 的指定页，从 1 开始' },
      offset: { type: 'integer', description: '续读时传入上次的 nextOffset，其他参数保持一致' },
    },
    output,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { actor, check, signal } = toolSession(active, service, exec)
      const result = await service.readReference(actor, args, check, signal)
      const url = citation(active, referenceId(result.path), args.page, service.webOrigin)
      return url ? { ...result, url } : result
    },
  })
}
export async function apply(ctx) {
  const repo = await openRepository(ctx.storageDomain, ctx.get('postgresPersistence'))
  let files, old
  try {
    const namespace = repo.settings.get().namespace
    old = await openOriginals(ctx, namespace)
    files = await connectOriginals(ctx, namespace, old)
  } catch (e) {
    await old?.close()
    await repo.close()
    throw e
  }
  const service = new KnowledgeBase(repo, files, ctx.credentials, {
    lifecycle: () => ctx.get('platform.accountLifecycle.v1'),
    administrator: process.env.DSH_AUTH_DEPLOYMENT_ADMIN_ID,
  })
  service.webOrigin = process.env.DSH_RAG_WEB_ORIGIN || await readFile(dshHomePath('ui-rag-transport', 'web-origin'), 'utf8')
    .then(value => value.trim()).catch(error => { if (error.code !== 'ENOENT') throw error })
  const imports = new Imports(service, dshHomePath('ui-rag', repo.settings.get().namespace, 'incoming'), {
    authorized: (id) => {
      const auth = ctx.get('userAuth')
      return auth ? auth.authorizeUser(id, 'system.self.access')?.user?.id === id : undefined
    },
    removed: (id) => {
      const lifecycle = ctx.get('platform.accountLifecycle.v1')
      return lifecycle?.version === 1 && lifecycle.state(id)?.status === 'deleted'
    },
    warn: () => {
      if (!service.signal.aborted) ctx.logger.warn('知识库上传队列维护等待重试')
    },
  })
  ctx.effect(
    () => async () => {
      await imports.close()
      await service.close()
      await files.close()
      await repo.close()
    },
    'ui-rag: close repository and pending work',
  )
  await service.start()
  await imports.start()
  const reconcile = () => {
    void service.maintain()?.catch(() => {
      if (!service.signal.aborted) ctx.logger.warn('知识库归档或文件迁移等待重试')
    })
  }
  ctx.inject(['platform.accountLifecycle.v1'], (active) => {
    active.on('platform/account-lifecycle-changed', reconcile)
    active.on('platform/account-lifecycle-changed', () => imports.kick())
    reconcile()
  })
  ctx.effect(() => {
    const timer = setInterval(reconcile, 60_000).unref()
    return () => clearInterval(timer)
  }, 'ui-rag: account retirement and file migration')
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: '/api/ui-rag',
        auth: 'required',
        handler: createHandler(ctx, service, imports),
      }),
    'ui-rag: authenticated HTTP routes',
  )
  ctx.inject(['tools', 'userAuth', 'platform.sessionOwnership.v1'], (active) => {
    active.effect(() => active.tools.register(searchTool(active, service)), 'ui-rag: session retrieval tool')
    active.effect(() => active.tools.register(readTool(active, service)), 'ui-rag: session original reader')
  })
}
