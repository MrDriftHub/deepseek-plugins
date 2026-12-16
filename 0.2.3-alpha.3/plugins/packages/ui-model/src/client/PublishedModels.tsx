import { Fragment, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CatalogGroup } from '../native-models.js'
import { ModelLoadState } from './ModelLoadState.tsx'
import styles from './ModelsSection.module.css'

export function PublishedModels({ groups, error, locked, select, remove }: {
  groups?: CatalogGroup[]; error: string; locked: boolean
  select: (provider: string, model: string) => void
  remove: (provider: string, model: string) => void
}) {
  const id = useId()
  const [pending, setPending] = useState<{ provider: string; model: string }>()
  const panel = useRef<HTMLDivElement>(null)
  const focus = useRef<number>()
  const cancel = useRef<HTMLButtonElement>(null)
  const warning = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { setPending(undefined) }, [groups])
  useLayoutEffect(() => {
    if (pending) {
      cancel.current?.focus()
      warning.current?.scrollIntoView({ block: 'nearest' })
    } else if (!locked && focus.current !== undefined && panel.current) {
      const buttons = panel.current.querySelectorAll<HTMLButtonElement>('button[data-delete]')
      const next = buttons[Math.min(focus.current, buttons.length - 1)]
      const destination = next ?? panel.current
      destination.focus()
      focus.current = undefined
    }
  }, [pending, locked])
  return <div ref={panel} className={styles['publishedModels']} role="region" tabIndex={-1}
    aria-labelledby={id}
    onKeyDown={event => {
      if (!pending || event.key !== 'Escape') return
      event.stopPropagation()
      event.preventDefault()
      setPending(undefined)
    }}>
    <h3 id={id}>模型列表</h3>
    {error || !groups ? <ModelLoadState label="正在读取模型列表" error={error} />
      : !groups.length ? <p className={styles['intro']}>暂无模型</p>
        : <table aria-labelledby={id}>
          <thead><tr><th scope="col">供应商</th><th scope="col">模型名称</th><th scope="col">操作</th></tr></thead>
          {groups.map(group => <tbody key={group.provider}>
            {group.models.map(model => {
              const confirming = pending?.provider === group.provider && pending.model === model.id
              const label = group.name + ' · ' + model.name + (model.name === model.id ? '' : ' (' + model.id + ')')
              const choose = () => {
                if (locked) return
                focus.current = undefined
                setPending(undefined)
                select(group.provider, model.id)
              }
              return <Fragment key={model.id}>
                <tr className={styles['publishedRow']} aria-disabled={locked}>
                  <td title={group.name} onClick={choose}>{group.name}</td>
                  <td>
                    <button type="button" className={styles['publishedName']} title={model.id}
                      aria-label={'编辑 ' + label} disabled={locked} onClick={choose}>{model.name}</button>
                  </td>
                  <td>
                    {confirming
                      ? <button type="button" ref={cancel} data-delete className={styles['secondaryButton']}
                          onClick={() => setPending(undefined)}>取消</button>
                      : <button type="button" data-delete className={styles['dangerButton']} disabled={locked}
                          aria-label={'删除 ' + label} onClick={event => {
                            const buttons = panel.current?.querySelectorAll<HTMLButtonElement>('button[data-delete]')
                            focus.current = Array.from(buttons ?? []).indexOf(event.currentTarget)
                            setPending({ provider: group.provider, model: model.id })
                          }}>删除</button>}
                  </td>
                </tr>
                {confirming && <tr><td colSpan={3}>
                  <div ref={warning} className={styles['modelWarning']}>
                    <span id={id + '-warning'} role="alert">从所有账号的模型列表中删除？供应商配置和密钥将保留。</span>
                    <button type="button" className={styles['dangerButton']} disabled={locked}
                      aria-describedby={id + '-warning'} aria-label={'确认删除 ' + label}
                      onClick={() => {
                        setPending(undefined)
                        remove(group.provider, model.id)
                      }}>确认删除</button>
                  </div>
                </td></tr>}
              </Fragment>
            })}
          </tbody>)}
        </table>}
  </div>
}
