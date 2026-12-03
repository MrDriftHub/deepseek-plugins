/** Official DSH 0.2.3-alpha.3 More menu rows with enterprise plugin navigation. */
import {
  Button, IconCheckOutlineRegular, IconPinOutlineRegular, IconPluginPinwheelOutlineRegular, MenuItemButton, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import stylesheet from './EntryMenu.css?inline'

/** Navigation region whose More menu hosts one registration. */
export type EntryRegion = 'sidebar' | 'conversation' | 'rightbar'

/** Region identity and footer actions injected into each registration. */
export interface EntryMenuInjected {
  /** Region of this registration; determines its entry and pin controls. */
  readonly region: EntryRegion
  readonly hooks: {
    /** Whether the Plugins page navigation service is present; the discovery row shows only while it is. */
    readonly pluginNavigation: HostObservable<boolean>
  }
  /** Open the Plugins main list. */
  readonly browsePlugins: () => void
}

// The three region owners declare the same fields; the sidebar's slot names them.
type EntryMenuContentProps = PropsRuntime<'sidebar.panellist.actions'>
  & PropsRenderFactories & PropsLocale<'platformEntryNavigation'> & InjectFace<EntryMenuInjected>

/**
 * Render unpinned sidebar entries or folded Conversation Views, followed by discovery where available.
 * @param props - Owner dismissal callback, injected actions, and localized copy.
 * @returns Menu rows for the region's More menu.
 */
export function EntryMenuContent({
  entries, onOpen, onPinnedChange, region, onDismiss, usePluginNavigation, browsePlugins, t, renderFactorySlot,
}: EntryMenuContentProps) {
  const moreEntries = region === 'sidebar' ? entries.filter(entry => !entry.pinned) : region === 'conversation' ? entries : []
  const browsable = usePluginNavigation(present => present && region !== 'sidebar')
  return <>
    <style>{stylesheet}</style>
    {moreEntries.map(entry => <div key={entry.id} className={region === 'sidebar' ? 'dsh-platform-sidebar-entry' : undefined}>
      <MenuItemButton current={entry.active === true} icon={region === 'sidebar' ? (
        <span className="dsh-platform-entry-icon" aria-hidden="true">
          {renderFactorySlot('sidebar.panel.icon', { id: entry.id, size: 16, active: entry.active === true })}
        </span>
      ) : undefined}
      onSelect={() => { onDismiss(); onOpen(entry.id) }}>
        <span className="dsh-platform-entry-name">
          <span className="dsh-platform-entry-title">{entry.label}</span>
          {entry.active === true && <IconCheckOutlineRegular size={16} className="dsh-platform-entry-active" />}
        </span>
      </MenuItemButton>
      {region === 'sidebar' && <span className="dsh-platform-entry-pin-anchor">
        <Tooltip label={t('pinTooltip')} side="bottom" align="end" delayMs={500} portal>
          <Button size="sm" role="menuitem" className="dsh-platform-entry-pin" aria-label={t('pin', { name: entry.label })}
            onClick={() => { onDismiss(); onPinnedChange(entry.id, true) }}>
            <IconPinOutlineRegular size={14} />
          </Button>
        </Tooltip>
      </span>}
    </div>)}
    {browsable && <MenuItemButton separatorBefore={moreEntries.length > 0} icon={<IconPluginPinwheelOutlineRegular size={16} />}
      onSelect={() => { onDismiss(); browsePlugins() }}>
      {t('install')}
    </MenuItemButton>}
  </>
}
