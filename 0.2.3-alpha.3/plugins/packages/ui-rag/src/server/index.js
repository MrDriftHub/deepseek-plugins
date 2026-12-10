import { defineTool } from '@deepseek-ai/dsh-tools'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { openRepository, requireValue } from './state.js'
import { openOriginals } from './originals.js'
import { createHandler } from './http.js'
import { KnowledgeBase } from './service.js'
import { Imports } from './imports.js'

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
      '检索当前账号启用的知识库，返回片段、作者、位置、得分和可交给 rag_read 的文件路径。省略 query 可列出库名、简介和 ID。',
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
      return service.search(actor, args, check, signal)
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
      return service.readReference(actor, args, check, signal)
    },
  })
}
export async function apply(ctx) {
  const repo = await openRepository(ctx.storageDomain, ctx.get('postgresPersistence'))
  let files
  try {
    files = await openOriginals(ctx, repo.settings.get().namespace)
  } catch (e) {
    await repo.close()
    throw e
  }
  const service = new KnowledgeBase(repo, files, ctx.credentials, {
    lifecycle: () => ctx.get('platform.accountLifecycle.v1'),
    administrator: process.env.DSH_AUTH_DEPLOYMENT_ADMIN_ID,
  })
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
