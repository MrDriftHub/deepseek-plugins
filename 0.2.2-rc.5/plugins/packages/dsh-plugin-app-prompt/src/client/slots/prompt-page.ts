import type { SlotsService } from '../index'
import type { PermissionHandle } from '../state/permission'
import { NS } from '../locales/messages'
import type { Translate } from '../locales/messages'
import type { ModelOptionsFace } from '../state/models'
import { Launcher, PromptPage, promptTabs } from '../pages/PromptPage'

export function mountPage(slots: SlotsService, models: ModelOptionsFace, permission: PermissionHandle, t: Translate,
  access: { can(key: string): boolean }) {
  const tabs = promptTabs.filter(tab => access.can('prompt.settings.' + tab))
  if (!tabs.length) return () => {}
  let release: (() => void) | undefined
  const update = () => {
    if (!permission.get().use) { release?.(); release = undefined; return }
    if (release) return
    const id = 'app-prompt'
    const page = slots.inject('main', () => slots.register({
      name: 'main', key: id, locale: NS, inject: () => ({ models, permission, t, tabs }),
    }, PromptPage))
    const launcher = slots.inject('sidebar.panellist', () => slots.register({
      name: 'sidebar.panellist', id, order: 18, label: () => t('settings.nav'),
    }, Launcher))
    release = () => { launcher(); page() }
  }
  const stop = permission.subscribe(update)
  update()
  return () => { stop(); release?.() }
}
