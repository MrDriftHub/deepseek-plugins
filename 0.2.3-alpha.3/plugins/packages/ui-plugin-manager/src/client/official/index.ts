/**
 * Plugin manager, browser half: the **Plugins** entry in the sidebar's More
 * menu and the management page it opens in the main column. The page installs, enables,
 * disables, and removes the bundles of the Host's profile through the
 * `pluginManager` Remote and switches their rows in the profile's user layer.
 * A plugin that carries its own configuration renders it on this page through
 * the slots the page declares (`slot-contract.ts`).
 */
import type {} from '@deepseek-ai/dsh-client-product-analytics/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: the root `main` keyed slot the page registers into, declared by
// ui-layout with the panel id brand, and the `sidebar.panellist.actions` list the
// entry registers into, declared by ui-sidebar.
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the ctx.remoteAccess Context merge.
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import { PluginManagerPage } from './PluginManagerPage.tsx'
import { createPluginHeaderRef } from './header-scroll.ts'
import { PluginRefreshToast, type PluginRefreshToastFace } from './PluginRefreshToast.tsx'
import { PluginsPanelAction } from './PluginsPanelAction.tsx'
import { configLedgerSource } from './config-ledger.ts'
import { tabLedgerSource } from './tab-ledger.ts'
import { isInstallPending, PluginManagerController } from './manager-store.ts'
import { en, ja, es, fr, de, ru, pt, zh, type PluginManagerLocaleKey } from './locales.ts'
import { createNavigationStore } from './navigation-store.ts'
import type {} from './slot-contract.ts'
import { AUTHORIZATION_SERVICE, observePluginAccess } from '../authorization.ts'
import { createManagerTransport, observeManagerEvents } from '../transport.ts'
import { NS_UPLOAD, en as uploadEn, zh as uploadZh } from '../upload.tsx'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Read-only management activity, independent of the visible Plugins page. */
    pluginChanges: {
      /**
       * Observe whether a bundle or one of its rows is being changed.
       * @param packageName Bundle package name.
       * @returns A snapshot source whose subscriptions belong to the caller.
       */
      bundle(packageName: string): HostObservable<boolean>
    }

    /** Cross-plugin navigation to the Plugins panel. */
    pluginNavigation: {
      /**
       * Open a bundle's details without changing the current Session.
       * An absent bundle displays the plugin list after loading.
       * @param packageName - npm package name of the bundle.
       */
      openBundle(packageName: string): void
      /** Open the Plugins main list without opening a dialog or changing the current Session. */
      openList(): void
    }
  }
}

export type { PluginManagerPageProps } from './PluginManagerPage.tsx'
export type { ConfigLedger, OfficialItem } from './config-ledger.ts'
export type { PluginManagerFace } from './manager-store.ts'
export type { PluginManagerLocaleKey } from './locales.ts'
export type {
  ConfigPageForm, PluginActivationOwnerProps, PluginAddActionsProps, PluginTabInstall, PluginTabProps, PluginTabUpdate,
  PluginConfigViewProps, PluginDetailProps, PluginPackageRef, PluginRowRef, PluginsSubject,
} from './slot-contract.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Plugin manager tab copy. */
    'pluginManager': PluginManagerLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'pluginManager'

/** The id shared by the sidebar entry and the main panel it opens. */
export const PANEL_ID = 'plugins' as MainPanelId

/** Services required by the sidebar registration, the Remote methods, and access; the inventory says whether the Host manages a profile. */
export const inject = ['slots', 'locale', 'configForms', 'layout']

/**
 * Contribute the Plugins entry to the sidebar with the management page it
 * opens, and keep it current on the Host's change events, while the current
 * Peer may list the installed bundles.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-plugin-manager: dictionaries')
  ctx.effect(() => ctx.locale.register(NS_UPLOAD, { zh: uploadZh, en: uploadEn }), 'ui-plugin-manager: upload dictionaries')
  ctx.inject([AUTHORIZATION_SERVICE], scope => {
    scope.effect(() => observePluginAccess(scope, denied =>
      scope.effect(() => mount(scope, denied), 'ui-plugin-manager: administrator panel')
    ), 'ui-plugin-manager: authorization state')
  })
}

function* mount(ctx: ClientContext, denied: () => void): Generator<() => unknown> {
    const uploadText = ctx.locale.bind(NS_UPLOAD)
    const lifetime = new AbortController()
    const controller = new PluginManagerController(ctx, createManagerTransport(denied, lifetime.signal))
    yield () => {
      lifetime.abort()
      controller.dispose()
      if (ctx.layout.panelInfo.getSnapshot().activePanelId === PANEL_ID) ctx.layout.selectPanel(null)
    }
    const face = controller.inject(configLedgerSource(ctx), tabLedgerSource(ctx), text => ctx.locale.resolveText(text))
    const panel = ctx.layout.panelInfo
    yield observeManagerEvents([panel, face.hooks.pluginManager], () => {
      const { busy, install, update } = controller.getSnapshot()
      return panel.getSnapshot().activePanelId === PANEL_ID || busy.length > 0
        || isInstallPending(install.phase) || install.enabling || update?.phase === 'running'
    }, {
      changed() {
        controller.details.reset()
        if (controller.getSnapshot().status !== 'idle') void controller.load()
      },
      installLog: chunk => controller.appendLog(chunk),
      installState: progress => controller.installProgress(progress),
      updateState: progress => controller.updateProgress(progress),
    })
    yield ctx.reflect.provide('pluginChanges', { bundle: (packageName: string) => controller.observeChanges(packageName) })
    const handle = createNavigationStore(), instance = handle.create()
    const store: typeof handle = { ...handle, create: () => instance }
    const openList = () => {
      ctx.layout.selectPanel(PANEL_ID)
      instance.actions.setTab('installed')
      instance.actions.setView({ kind: 'list' })
    }
    yield ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'plugin-manager.refresh-toast', locale: NS,
      inject: (): PluginRefreshToastFace => ({
        hooks: { pluginManager: face.hooks.pluginManager },
        dismissNotice: face.dismissNotice,
      }),
    }, PluginRefreshToast))
    yield ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main',
      key: PANEL_ID,
      locale: NS,
      store,
      inject: () => ({ ...face, createHeaderRef: createPluginHeaderRef, uploadText, denied }),
      children: {
        'plugins.add.actions': { kind: 'list', scope: 'root' },
        'plugins.tab': { kind: 'list', scope: 'root' },
        'plugins.item': { kind: 'list', scope: 'root' },
        'plugins.bundle.activation': { kind: 'keyed', scope: 'root' },
        'plugins.bundle.config': { kind: 'keyed', scope: 'root' },
        'plugins.row.config': { kind: 'keyed', scope: 'root' },
        'plugins.detail.actions': { kind: 'list', scope: 'root' },
        'plugins.detail.badge': { kind: 'list', scope: 'root' },
        'plugins.detail.section': { kind: 'list', scope: 'root' },
      },
    }, PluginManagerPage))
    yield ctx.layout.panelInfo.subscribe(() => {
      if (ctx.layout.panelInfo.getSnapshot().activePanelId !== PANEL_ID) {
        instance.actions.setView({ kind: 'list' })
        instance.actions.setUploadOpen(false)
      }
    })
    const disposeNavigation = ctx.reflect.provide('pluginNavigation', {
      openList,
      openBundle: (packageName: string) => {
        ctx.layout.selectPanel(PANEL_ID)
        instance.actions.setTab('installed')
        instance.actions.setView({ kind: 'package', name: packageName })
      },
    })
    yield () => { void disposeNavigation() }
    yield ctx.slots.inject('sidebar.panellist.actions', () => ctx.slots.register({
      name: 'sidebar.panellist.actions',
      id: PANEL_ID,
      order: 0,
      locale: NS,
      inject: () => ({
        archiveLabel: () => uploadText('title'),
        openPanel: openList,
        openInstall: () => { openList(); face.openInstall() },
        openUpload: () => { openList(); instance.actions.setUploadOpen(true) },
      }),
    }, PluginsPanelAction))
}
