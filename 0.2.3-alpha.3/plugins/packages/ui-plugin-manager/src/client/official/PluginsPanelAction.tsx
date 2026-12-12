import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { IconEllipsisOutlineRegular, IconPluginPinwheelOutlineRegular, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { PluginInstallOptions } from './PluginInstallMenu.tsx'
import { installPluginSubmenuLayout } from './plugin-submenu-layout.ts'
import stylesheet from './PluginInstallMenu.css?inline'

type PluginsPanelActionProps = PropsRuntime<'sidebar.panellist.actions'> & PropsLocale<'pluginManager'> & InjectFace<{
  archiveLabel: () => string
  openPanel: () => void
  openInstall: () => void
  openUpload: () => void
}>

/** Offer global plugin management and installation inside the sidebar's More menu. */
export function PluginsPanelAction({ t, archiveLabel, onDismiss, openPanel, openInstall, openUpload }: PluginsPanelActionProps): ReactNode {
  const [expanded, setExpanded] = useState(false)
  const optionsId = useId()
  const anchorName = `--dsh-platform-plugin-actions-${optionsId.replaceAll(':', '')}`
  const row = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const closeActions = useCallback((): void => {
    setExpanded(false)
    trigger.current?.focus()
  }, [])

  useLayoutEffect(() => {
    if (!expanded || !row.current || !menu.current) return
    const cleanup = installPluginSubmenuLayout(row.current, menu.current)
    menu.current.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true })
    return cleanup
  }, [expanded])

  useEffect(() => {
    if (!expanded || !row.current) return
    const owner = row.current.ownerDocument
    const handleEscape = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape' || (!row.current?.contains(owner.activeElement) && !menu.current?.contains(owner.activeElement))) return
      // Consume the first Escape before the enclosing menu's document listener.
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) closeActions()
    }
    const handleOutsidePointer = (event: PointerEvent): void => {
      if (event.target instanceof Node && !row.current?.contains(event.target) && !menu.current?.contains(event.target)) setExpanded(false)
    }
    owner.defaultView?.addEventListener('keydown', handleEscape, true)
    owner.addEventListener('pointerdown', handleOutsidePointer)
    return () => {
      owner.defaultView?.removeEventListener('keydown', handleEscape, true)
      owner.removeEventListener('pointerdown', handleOutsidePointer)
    }
  }, [expanded, closeActions])

  const navigateActions = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      closeActions()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    const index = items.indexOf(event.currentTarget.ownerDocument.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
    items[next]?.focus()
  }

  return (
    <>
      <style>{stylesheet}</style>
      <div ref={row} className="dsh-platform-plugin-more-row" role="presentation" style={{ anchorName }}>
        <MenuItemButton icon={<IconPluginPinwheelOutlineRegular size={16} />} onSelect={() => { onDismiss(); openPanel() }}>
          {t('panel')}
        </MenuItemButton>
        <button ref={trigger} type="button" role="menuitem" tabIndex={-1} className="dsh-platform-plugin-more-toggle"
          aria-label={t('chooseAddMethod')} aria-haspopup="menu" aria-expanded={expanded} aria-controls={expanded ? optionsId : undefined}
          onClick={() => { setExpanded(value => !value) }}
          onKeyDown={event => {
            if (event.key === 'ArrowRight') {
              event.preventDefault()
              setExpanded(true)
              if (expanded) menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
            }
            if (event.key === 'ArrowLeft' && expanded) {
              event.preventDefault()
              closeActions()
            }
          }}>
          <IconEllipsisOutlineRegular size={14} aria-hidden="true" />
        </button>
      </div>
      {expanded && <div ref={menu} id={optionsId} className="dsh-platform-plugin-more-install" role="menu"
        aria-label={t('chooseAddMethod')} style={{ positionAnchor: anchorName }} onKeyDown={navigateActions}>
        <PluginInstallOptions registryLabel={t('installExisting')} archiveLabel={archiveLabel()}
          openInstall={() => { onDismiss(); openInstall() }} openUpload={() => { onDismiss(); openUpload() }} />
      </div>}
    </>
  )
}
