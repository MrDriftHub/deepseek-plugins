/**
 * Prompt Enhancer browser half.
 *
 * Registers two seats:
 * - the composer's sparkle button in `conversation.input.right`;
 * - the plugin's settings page in `settings.section`, so the prompts and the
 *   hover/Tab switches live in the Settings dialog.
 *
 * The seats own UI state only: the Host owns model access and configuration,
 * and the composer's public `inputActions.setDraft` owns the draft write.
 * @module prompt-enhancer/client
 */
import type { Context } from '../types'
import { EnhancerButton } from './EnhancerButton'
import { centralSettings } from './api'
import { dictionaries, NS, type Translate } from './locales'
import { dismissNotice, NoticeOverlay } from './notice'
import { removeLayer } from './layer'
import { modelOptionsFace } from './models'
import { permissionHandle } from './permission'
import { EnhancerSettings, type SettingsFormFace, type SettingsSnapshot } from './SettingsPage'
import { workspaceContext } from './session-context'
import { installStyles } from './styles'
import { hideTooltip } from './Tooltip'

/** Slots service subset used here. */
interface SlotsService {
  inject(name: string, callback: () => unknown): void
  register(options: Record<string, unknown>, component: unknown): unknown
}

/** Locale service subset used here. */
interface LocaleService {
  register(namespace: string, dictionary: Record<string, Record<string, string>>): () => void
  bind(namespace: string): Translate
}

export const inject = ['slots', 'locale', 'remote', 'remote.session', 'sessions']

/** Stable snapshot for a deployment that serves no namespace for this entry. */
const UNAVAILABLE: SettingsSnapshot = { status: 'unavailable', writable: false }
const LOADING: SettingsSnapshot = { status: 'loading', writable: false }

/**
 * Read and update the plugin's central settings from the Settings dialog.
 * @param ctx - the browser plugin context.
 * @returns the stable callbacks handed to the section.
 */
function settingsFace(ctx: Context): SettingsFormFace {
  const listeners = new Set<() => void>()
  let snapshot = LOADING
  let disposed = false
  let request: AbortController | undefined
  const publish = (): void => { for (const listener of listeners) listener() }
  const load = (): void => {
    if (request || disposed || listeners.size === 0) return
    const controller = new AbortController()
    request = controller
    void centralSettings(AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)])).then(value => {
      if (controller.signal.aborted) return
      snapshot = value
    }, () => {
      if (controller.signal.aborted) return
      snapshot = UNAVAILABLE
    }).finally(() => {
      if (request !== controller) return
      request = undefined
      publish()
    })
  }
  const clear = (): void => {
    request?.abort()
    request = undefined
    snapshot = LOADING
  }
  const lifetime = new AbortController()
  ctx.effect(() => () => {
    disposed = true
    lifetime.abort()
    clear()
    listeners.clear()
  }, 'prompt-enhancer: settings')
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      if (listeners.size === 1) load()
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) clear()
      }
    },
    mutate: async (ops, revision) => {
      snapshot = await centralSettings(AbortSignal.any([lifetime.signal, AbortSignal.timeout(15_000)]), ops, revision)
      publish()
      return true
    },
  }
}

/**
 * Register dictionaries, styles, the composer seat, and the settings page.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const slots = ctx.get('slots') as SlotsService | undefined
  const locale = ctx.get('locale') as LocaleService | undefined
  if (slots === undefined || locale === undefined) {
    throw new Error('prompt-enhancer 客户端需要 slots 和 locale')
  }
  const t = locale.bind(NS)
  const face = settingsFace(ctx)
  const permission = permissionHandle(ctx)
  const models = modelOptionsFace(ctx)

  ctx.effect(() => locale.register(NS, dictionaries), 'prompt-enhancer: dictionaries')
  ctx.effect(() => installStyles(), 'prompt-enhancer: styles')
  ctx.effect(() => () => {
    dismissNotice()
    hideTooltip()
    removeLayer()
  }, 'prompt-enhancer: transient surfaces')

  slots.inject('shell.overlay', () => slots.register({
    name: 'shell.overlay',
    id: 'prompt-enhancer-notice',
  }, NoticeOverlay))

  // The central route also verifies the browser's identity on every request.
  let composerRegistered = false
  const registerComposer = (): void => {
    if (composerRegistered) return
    composerRegistered = true
    slots.inject('conversation.input.right', () => slots.register({
      name: 'conversation.input.right',
      id: 'prompt-enhancer',
      order: 20,
      locale: NS,
      inject: (sessionId: string) => ({
        sessionId,
        permission,
        getWorkspaceContext: (id: string, config: Parameters<typeof workspaceContext>[2]) => workspaceContext(ctx, id, config),
      }),
    }, EnhancerButton))
  }

  // Deployment-wide instructions and the auxiliary model are a management
  // surface (`feature.settings`). Members keep the composer gesture; the entry
  // appears once an administrator grant is resolved and disappears from the
  // page on revocation (the section itself renders nothing without `manage`).
  let settingsRegistered = false
  const registerSettings = (): void => {
    if (settingsRegistered) return
    settingsRegistered = true
    slots.inject('settings.section', () => slots.register({
      name: 'settings.section',
      id: 'prompt-enhancer',
      order: 60,
      label: () => t('settings.nav'),
      locale: NS,
      inject: () => ({ form: face, models, permission }),
    }, EnhancerSettings))
  }
  const registerPermitted = (): void => {
    const granted = permission.get()
    if (granted.use) registerComposer()
    if (granted.manage) registerSettings()
  }
  registerPermitted()
  ctx.effect(() => permission.subscribe(registerPermitted), 'prompt-enhancer: feature permissions')
}
