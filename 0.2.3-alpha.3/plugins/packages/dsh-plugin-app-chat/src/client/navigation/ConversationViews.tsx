import * as React from 'react'
import { IconCheckOutlineRegular, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'

const stylesheet = ".dsh-platform-entry-name { display: flex; align-items: center; gap: 8px; }\n.dsh-platform-entry-title { min-width: 0; overflow-wrap: anywhere; white-space: normal; }\n.dsh-platform-entry-active { flex: none; margin-left: auto; }"

export function ConversationViews({ entries, onOpen, onDismiss }: PropsRuntime<'conversation.session.header.views.actions'>) {
  return <>
    <style>{stylesheet}</style>
    {entries.map(entry => (
      <MenuItemButton key={entry.id} current={entry.active === true}
        onSelect={() => { onDismiss(); onOpen(entry.id) }}>
        <span className="dsh-platform-entry-name">
          <span className="dsh-platform-entry-title">{entry.label}</span>
          {entry.active === true && <IconCheckOutlineRegular size={16} className="dsh-platform-entry-active" />}
        </span>
      </MenuItemButton>
    ))}
  </>
}
