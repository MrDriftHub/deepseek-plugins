import { submit } from './transport/audit.js'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { openRepository } from './storage/repository.js'
import { openOriginals } from './documents/originals.js'
import { retrievalKey, retrievalService } from './retrieval.js'
import { createHandler } from './transport/http.js'
import { KnowledgeBase } from './services/service.js'
import { Imports } from './imports/queue.js'
import { searchTool, readTool, registerPrompt } from './transport/tools.js'
import { fileProjection } from './documents/session-files.js'
import { connectOriginals } from './documents/remote-originals.js'

export const name = 'ui-rag'
export const inject = ['persistence.rag', 'webServer']
export async function apply(ctx) {
  ctx.inject(['access.permissions'], scope => {
    const registry = scope.get('access.permissions')
    scope.effect(() => registry.register({
      id: 'rag', label: '知识库', children: [
        { id: 'library', label: '知识库', type: 'page' },
      ],
    }))
  })
  ctx.inject(['sessionProjections'], async active => {
    await active.sessionProjections.register(fileProjection)
  })
  const storage = ctx.get('persistence.rag')
  const repo = await openRepository(storage.domain, storage)
  let files, old
  try {
    const namespace = repo.settings.get().namespace
    old = await openOriginals(ctx, namespace)
    files = await connectOriginals(ctx, old, repo)
  } catch (e) {
    await old?.close()
    await repo.close()
    throw e
  }
  const service = new KnowledgeBase(repo, files, storage.credentials, {
    audit: event => submit(ctx, event),
    publish: (event, metrics) => ctx.parallel(event, metrics),
    lifecycle: () => ctx.get('platform.accountLifecycle'),
    administrator: process.env.DSH_AUTH_DEPLOYMENT_ADMIN_ID,
  })
  service.webOrigin = process.env.DSH_RAG_WEB_ORIGIN?.trim() || undefined
  const imports = new Imports(service, dshHomePath('ui-rag', repo.settings.get().namespace, 'incoming'), {
    authorized: (id) => {
      const auth = ctx.get('userAuth')
      return auth ? auth.authorizeUser(id, 'system.self.access')?.user?.id === id : undefined
    },
    removed: (id) => {
      const lifecycle = ctx.get('platform.accountLifecycle')
      return typeof lifecycle?.state === 'function' && lifecycle.state(id)?.status === 'deleted'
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
  ctx.provide(retrievalKey, retrievalService(ctx, service))
  const reconcile = () => {
    void service.maintain()?.catch(() => {
      if (!service.signal.aborted) ctx.logger.warn('知识库归档或文件迁移等待重试')
    })
  }
  ctx.inject(['platform.accountLifecycle'], (active) => {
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
  ctx.inject(['tools', 'userAuth', 'platform.sessionOwnership'], (active) => {
    registerPrompt(active, service)
    active.effect(() => active.tools.register(searchTool(active, service)), 'ui-rag: session retrieval tool')
    active.effect(() => active.tools.register(readTool(active, service)), 'ui-rag: session original reader')
  })
}
