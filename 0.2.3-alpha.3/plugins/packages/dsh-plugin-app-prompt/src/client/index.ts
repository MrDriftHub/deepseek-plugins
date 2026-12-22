import type { Context } from '../contracts/runtime'
import { dictionaries, NS, type Translate } from './locales/messages'
import { dismissNotice, NoticeOverlay } from './components/notice'
import { removeLayer } from './components/layer'
import { hideTooltip } from './components/Tooltip'
import { modelOptionsFace } from './state/models'
import { permissionHandle } from './state/permission'
import { installStyles } from './styles'
import { mountPage } from './slots/prompt-page'
import { mountComposer } from './slots/composer'

/** Slots service subset used here. */
export interface SlotsService {
  inject(name: string, callback: () => unknown): () => void
  register(options: Record<string, unknown>, component: unknown): unknown
}

/** Locale service subset used here. */
interface LocaleService {
  register(namespace: string, dictionary: Record<string, Record<string, string>>): () => void
  bind(namespace: string): Translate
}

export const inject = ['slots', 'locale', 'remote', 'remote.session', 'sessions', 'authorizationState']

export function apply(ctx: Context): void {
  const slots = ctx.get('slots') as SlotsService | undefined
  const locale = ctx.get('locale') as LocaleService | undefined
  if (slots === undefined || locale === undefined) {
    throw new Error('app-prompt 客户端需要 slots 和 locale')
  }
  const permission = permissionHandle(ctx)
  const models = modelOptionsFace(ctx)

  ctx.effect(() => locale.register(NS, dictionaries), 'app-prompt: dictionaries')
  ctx.effect(() => installStyles(), 'app-prompt: styles')
  ctx.effect(() => () => {
    dismissNotice()
    hideTooltip()
    removeLayer()
  }, 'app-prompt: transient surfaces')

  slots.inject('shell.overlay', () => slots.register({
    name: 'shell.overlay',
    id: 'app-prompt-notice',
  }, NoticeOverlay))

  ctx.effect(() => mountComposer(ctx, slots, permission), 'app-prompt: composer')
  ctx.inject(['access.state'], scope => {
    const access = scope.get('access.state') as { can(key: string): boolean; when(key: string, mount: () => () => void): () => void }
    scope.effect(() => access.when('prompt.settings', () => mountPage(slots, models, permission, locale.bind(NS), access)))
  })
}
