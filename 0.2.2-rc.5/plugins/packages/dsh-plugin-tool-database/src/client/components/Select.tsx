/**
 * 用宿主浮层原语拼的 listbox。原生 select 的展开层由系统绘制，深色面板会弹出浅色菜单。
 * 单选在触发器上管理焦点，多选在打开的列表上管理焦点。
 * @module dsh-db/client/Select
 */

import React, { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import {
  MenuSurface as HostMenuSurface,
  useDismissOnOutsidePointer,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { installSelectLayoutFallback } from './select-layout.js'

/**
 * 旧宿主没有 MenuSurface 时退回普通 div，避免 import 为 undefined 把面板打挂。
 */
const MenuSurface = (HostMenuSurface as React.ElementType | undefined) ?? 'div'

export interface SelectOption<T extends string> {
  value: T
  label: string
  /** 选项下方的一行说明。 */
  hint?: string
  disabled?: boolean
}

interface SharedSelectProps<T extends string> {
  id?: string
  options: ReadonlyArray<SelectOption<T>>
  disabled?: boolean
  /** 没有可见 label 时的无障碍名称。 */
  ariaLabel?: string
  /** 加在触发器上，让表单布局规则继续生效。 */
  className?: string
}

export type SelectProps<T extends string> = SharedSelectProps<T> & (
  | { multiple?: false; value: T; onChange: (value: T) => void }
  | { multiple: true; value: readonly T[]; onChange: (value: T[]) => void }
)

function CheckIcon() {
  return (
    <svg width={12} height={12} viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="m2.5 6.2 2.4 2.3 4.6-5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function ChevronIcon() {
  return (
    <svg width={12} height={12} viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="m3 4.75 3 3 3-3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function Select<T extends string>(props: SelectProps<T>) {
  const { id, options, disabled = false, ariaLabel, className, multiple } = props
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const selectedValues = props.multiple ? props.value : [props.value]
  const selectedLabels = selectedValues.map(value => options.find(option => option.value === value)?.label ?? '')
  const firstSelected = selectedLabels[0] ?? ''
  const displayValue = multiple && selectedLabels.length > 1 ? `${firstSelected} +${selectedLabels.length - 1}` : firstSelected
  const anchorStyle: CSSProperties & Record<'--dsh-db-select-anchor', string> = {
    '--dsh-db-select-anchor': `--dsh-db-select-${listId.replaceAll(':', '')}`,
  }

  useDismissOnOutsidePointer(rootRef, open, closeList, panelRef)

  const optionId = (index: number): string => `${listId}-option-${index}`
  const enabled = (index: number): boolean => options[index] !== undefined && options[index].disabled !== true

  function openList() {
    const selectedIndex = options.findIndex(option => option.value === selectedValues[0] && !option.disabled)
    setActive(selectedIndex >= 0 ? selectedIndex : Math.max(0, options.findIndex(option => !option.disabled)))
    setOpen(true)
    if (!multiple) triggerRef.current?.focus({ preventScroll: true })
  }

  function closeList() {
    setOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    const trigger = triggerRef.current
    const panel = panelRef.current
    const list = listRef.current
    if (!open || !trigger || !panel || !list) return
    const cleanup = installSelectLayoutFallback(trigger, panel, list)
    if (multiple) list.focus({ preventScroll: true })
    return cleanup
  }, [open, multiple])

  // 键盘移动时让高亮行滚进视野。
  useEffect(() => {
    if (!open) return
    document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const move = (step: 1 | -1): void => {
    if (options.length === 0) return
    let index = active
    for (let count = 0; count < options.length; count += 1) {
      index = (index + step + options.length) % options.length
      if (enabled(index)) {
        setActive(index)
        return
      }
    }
  }

  const commit = (index: number): void => {
    const option = options[index]
    if (option === undefined || option.disabled === true) return
    if (props.multiple) {
      const next = props.value.includes(option.value)
        ? props.value.filter(value => value !== option.value)
        : [...props.value, option.value]
      props.onChange(next)
      setActive(index)
      return
    }
    props.onChange(option.value)
    closeList()
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>): void => {
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        openList()
      }
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeList()
      return
    }
    if (event.key === 'Tab') {
      closeList()
      return
    }
    if (event.key === 'ArrowDown') { event.preventDefault(); move(1); return }
    if (event.key === 'ArrowUp') { event.preventDefault(); move(-1); return }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      let index = event.key === 'Home' ? options.findIndex(option => !option.disabled) : options.length - 1
      while (index >= 0 && !enabled(index)) index -= 1
      if (index >= 0) setActive(index)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); commit(active) }
  }

  return (
    <div ref={rootRef} className="dshDbSelectRoot">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={className === undefined ? 'dshDbSelect' : `dshDbSelect ${className}`}
        style={anchorStyle}
        role={multiple ? undefined : 'combobox'}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && !multiple && options[active] ? optionId(active) : undefined}
        aria-label={ariaLabel}
        aria-describedby={multiple ? `${listId}-value` : undefined}
        disabled={disabled}
        onClick={open ? closeList : openList}
        onKeyDown={onKeyDown}
      >
        <span className="dshDbSelectValue" title={multiple ? selectedLabels.join('、') : undefined}>{displayValue}</span>
        {multiple && <span id={`${listId}-value`} hidden>{selectedLabels.join('、')}</span>}
        <span className="dshDbSelectChevron" aria-hidden="true"><ChevronIcon /></span>
      </button>

      {open ? (
        <div
          ref={panelRef}
          className={multiple ? 'dshDbSelectPanel dshDbMultiSelectPanel' : 'dshDbSelectPanel'}
          style={anchorStyle}
        >
          <MenuSurface ref={listRef} role="listbox" id={listId} className="dshDbSelectList" aria-label={ariaLabel}
            aria-multiselectable={multiple || undefined} aria-activedescendant={multiple && options[active] ? optionId(active) : undefined}
            tabIndex={multiple ? -1 : undefined} onKeyDown={multiple ? onKeyDown : undefined}>
            {options.map((option, index) => (
              <div
                key={option.value}
                id={optionId(index)}
                role="option"
                aria-selected={selectedValues.includes(option.value)}
                aria-disabled={option.disabled || undefined}
                data-active={index === active}
                data-selected={selectedValues.includes(option.value)}
                className="dshDbSelectOption"
                onPointerEnter={() => { if (enabled(index)) setActive(index) }}
                onMouseDown={event => event.preventDefault()}
                onClick={() => commit(index)}
              >
                {multiple && <span className="dshDbMultiSelectCheck" aria-hidden="true">
                  {selectedValues.includes(option.value) && <CheckIcon />}
                </span>}
                <span className="dshDbSelectOptionText">
                  <span>{option.label}</span>
                  {option.hint === undefined ? null : <small className="dshDbSelectOptionHint">{option.hint}</small>}
                </span>
                {!multiple && <span className="dshDbSelectOptionCheck" aria-hidden="true">
                  {selectedValues.includes(option.value) && <CheckIcon />}
                </span>}
              </div>
            ))}
          </MenuSurface>
        </div>
      ) : null}
    </div>
  )
}
