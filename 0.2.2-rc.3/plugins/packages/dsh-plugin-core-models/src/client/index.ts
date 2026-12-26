import type { Context } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { IconDatabaseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { AUTHORIZATION_SERVICE, canManageGlobalModels, canRevealSavedKey, createPermissionStore } from './state/permission.ts'
import { ModelsPage } from './pages/ModelsPage.tsx'

interface AccessState {
  can(permission: string): boolean
  subscribe(refresh: () => void): () => void
}

export const inject = ['slots']
export function apply(ctx: Context) {
  ctx.inject(['access.state', AUTHORIZATION_SERVICE], active => {
    const access = active.get('access.state') as AccessState
    const permission = createPermissionStore(active)
    const id = 'models' as MainPanelId
    active.effect(() => {
      let release: (() => void) | undefined
      let preview: boolean | undefined
      function update() {
        const view = permission.getSnapshot()
        const next = access.can('models.manage') && canManageGlobalModels(view) ? canRevealSavedKey(view) : undefined
        if (next === preview) return
        release?.()
        release = undefined
        preview = next
        if (next !== undefined) {
          const page = active.slots.inject('main', () => active.slots.register({
            name: 'main', key: id, inject: () => ({ canReveal: next }),
          }, ModelsPage))
          const sidebar = active.slots.inject('sidebar.panellist', () => active.slots.register({
            name: 'sidebar.panellist', id, order: 17, label: () => '模型',
          }, IconDatabaseOutlineRegular))
          release = () => { sidebar(); page() }
        }
      }
      const stopAccess = access.subscribe(update)
      const stopPermission = permission.subscribe(update)
      update()
      return () => { stopAccess(); stopPermission(); release?.(); permission.dispose() }
    }, 'models: authorized sidebar and page')
  })
}
