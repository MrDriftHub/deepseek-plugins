import type { KeyboardEvent, ChangeEvent } from 'react'

interface NavProps<K extends string> {
  label: string
  items: readonly K[]
  name: (key: K) => string
  value: K
  select: (key: K) => void
  horizontal?: boolean
}

export function SettingsNav<K extends string>({ label, items, name, value, select, horizontal }: NavProps<K>) {
  function move(event: KeyboardEvent<HTMLButtonElement>) {
    const index = items.indexOf(value)
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : event.key === (horizontal ? 'ArrowRight' : 'ArrowDown') ? (index + 1) % items.length
      : event.key === (horizontal ? 'ArrowLeft' : 'ArrowUp') ? (index + items.length - 1) % items.length : -1
    if (target < 0) return
    event.preventDefault()
    select(items[target])
    event.currentTarget.parentElement?.querySelectorAll('button')[target]?.focus()
  }
  return <>
    <nav className={horizontal ? 'prompt-main-nav' : 'prompt-settings-nav'} role="tablist"
      aria-orientation={horizontal ? 'horizontal' : 'vertical'} aria-label={label}>
      {items.map(key => <button key={key} type="button" role="tab" aria-selected={value === key}
        id={'prompt-tab-' + key} aria-controls={'prompt-panel-' + key} tabIndex={value === key ? 0 : -1}
        onKeyDown={move} onClick={() => select(key)}>{name(key)}</button>)}
    </nav>
    {!horizontal && <select aria-label={label} className="prompt-settings-select" value={value}
      onChange={(event: ChangeEvent<HTMLSelectElement>) => select(event.currentTarget.value as K)}>
      {items.map(key => <option key={key} value={key}>{name(key)}</option>)}
    </select>}
  </>
}
