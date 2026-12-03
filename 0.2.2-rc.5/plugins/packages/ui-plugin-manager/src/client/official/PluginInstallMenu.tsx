import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { IconDownloadOutlineRegular, IconUploadOutlineRegular, Menu, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import stylesheet from './PluginInstallMenu.css?inline'

type TriggerProps = {
  'aria-label': string
  'aria-haspopup': 'menu'
  'aria-expanded': boolean
  onClick: () => void
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
}

type PluginInstallOptionsProps = {
  registryLabel: string
  archiveLabel: string
  openInstall: () => void
  openUpload: () => void
}

type PluginInstallMenuProps = PluginInstallOptionsProps & {
  label: string
  renderTrigger: (props: TriggerProps) => ReactNode
}

/** Both installation routes use the host menu's native rows. */
export function PluginInstallOptions({ registryLabel, archiveLabel, openInstall, openUpload }: PluginInstallOptionsProps): ReactNode {
  return (
    <>
      <MenuItemButton icon={<IconDownloadOutlineRegular size={14} />} onSelect={openInstall}>{registryLabel}</MenuItemButton>
      <MenuItemButton icon={<IconUploadOutlineRegular size={14} />} onSelect={openUpload}>{archiveLabel}</MenuItemButton>
    </>
  )
}

/** The toolbar and sidebar offer the same two global installation routes. */
export function PluginInstallMenu({ label, renderTrigger, openInstall, openUpload, ...labels }: PluginInstallMenuProps): ReactNode {
  const [open, setOpen] = useState(false)
  const close = () => { setOpen(false) }

  return (
    <>
      <style>{stylesheet}</style>
      <Menu open={open} onClose={close} align="end" portal autoFocus dense listClassName="dsh-platform-plugin-install-menu"
        anchor={renderTrigger({
          'aria-label': label,
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          onClick: () => { setOpen(value => !value) },
          onKeyDown: event => {
            if (open || event.key !== 'ArrowDown') return
            event.preventDefault()
            setOpen(true)
          },
        })}>
        <PluginInstallOptions {...labels} openInstall={() => { close(); openInstall() }} openUpload={() => { close(); openUpload() }} />
      </Menu>
    </>
  )
}
