import { readFile } from 'node:fs/promises'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { openRepository } from './state.js'
import { openOriginals } from './documents/originals.js'
import { retrievalKey, retrievalService } from './retrieval.js'
import { createHandler } from './http.js'
import { KnowledgeBase } from './service.js'
import { Imports } from './imports/queue.js'
import { searchTool, readTool, registerPrompt } from './tools.js'
import { fileProjection } from './session-files.js'
import { connectOriginals } from './documents/remote-originals.js'

export const name = 'ui-rag'
export const inject = ['storageDomain', 'credentials', 'webServer']
export async function apply(ctx) {
  ctx.inject(['sessionProjections'], async active => {
    await active.sessionProjections.register(fileProjection)
  })
  const repo = await openRepository(ctx.storageDomain, ctx.get('postgresPersistence'), ctx.credentials)
  let files, old
  try {
    const namespace = repo.settings.get().namespace
    old = await openOriginals(ctx, namespace)
    files = await connectOriginals(ctx, namespace, old, repo)
  } catch (e) {
    await old?.close()
    await repo.close()
    throw e
  }
  const service = new KnowledgeBase(repo, files, ctx.credentials, {
    publish: (event, metrics) => ctx.parallel(event, metrics),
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
  ctx.provide(retrievalKey, retrievalService(ctx, service))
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
    registerPrompt(active, service)
    active.effect(() => active.tools.register(searchTool(active, service)), 'ui-rag: session retrieval tool')
    active.effect(() => active.tools.register(readTool(active, service)), 'ui-rag: session original reader')
  })
}
