import { MonitoringRepository } from './storage/repository.js'
import { Store } from './services/store.js'
import { observe } from '../collection/observe.js'
import { runtimeMonitor } from './reports/platform.js'
import { permissions } from '../permissions.js'
import { mountHandler } from './http/handler.js'

export const name = 'ui-request-diagnostics'
export const inject = ['persistence.monitoring','webServer','userAuth']

export async function apply(ctx) {
  ctx.inject(['access.permissions'], active => {
    const registry = active.get('access.permissions')
    active.effect(() => registry.register(permissions))
  })
  const routes = new MonitoringRepository(ctx.get('persistence.monitoring'))
  const store = new Store(routes,message => ctx.logger.warn(message))
  ctx.effect(() => () => store.close(), 'request diagnostics: flush storage')
  try {
    await routes.open()
    await store.restore()
  } catch {
    await routes.db?.close().catch(()=>{})
    routes.db = undefined
    ctx.logger.warn('监控存储暂不可用')
  }
  ctx.effect(() => {
    const timer = setInterval(() => { void store.enqueue(() => store.prune()) }, 3600000)
    timer.unref()
    return () => clearInterval(timer)
  }, 'request diagnostics: retention')
  const runtime=runtimeMonitor(store)
  ctx.effect(()=>runtime.start(),'monitoring: minute samples')
  const collector=mountHandler(ctx, store)
  observe(ctx,store,collector.record)
}
