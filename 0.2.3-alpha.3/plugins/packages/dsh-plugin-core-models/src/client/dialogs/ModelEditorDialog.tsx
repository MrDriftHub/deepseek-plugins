import { useEffect, useRef, useState } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { mount, type MountedModelsForm } from '../forms/configuration-form.tsx'
import type { ConfigurationFormSupplier } from '../../contracts/configuration.js'
import type { CatalogGroup } from '../../contracts/catalog.js'
import { api, denied, message, type SettingsData } from '../api/models-api.ts'
import type { ModelRow } from '../components/ModelsTable.tsx'
import { SupplierChoice } from '../components/SupplierChoice.tsx'
import formStyles from '../forms/ModelsSection.module.css'
import styles from '../pages/ModelsPage.module.css'

interface Props {
  canReveal: boolean
  data: SettingsData
  groups: CatalogGroup[]
  row?: ModelRow
  busy: boolean
  onSave(input: Record<string, unknown>): Promise<void>
  onClose(): void
  onDenied(cause: unknown): void
}

export function ModelEditorDialog({ canReveal, data, groups, row, busy, onSave, onClose, onDenied }: Props) {
  const element = useRef<HTMLDivElement>(null)
  const form = useRef<MountedModelsForm | null>(null)
  const [supplier, setSupplier] = useState<ConfigurationFormSupplier>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [valid, setValid] = useState(false)
  const locked = busy || loading

  useEffect(() => {
    if (!element.current) return
    const controller = new AbortController()
    const { signal } = controller
    const mounted = mount(element.current, {
      values: row ? { ...data.values, setupProvider: row.provider } : data.values,
      presentation: 'settings', hasPageHeading: true, disabled: false,
      changed: () => { if (!signal.aborted) setError('') },
      onBusyChange: value => { if (!signal.aborted) setLoading(value) },
      onSupplierChange: value => { if (!signal.aborted) setSupplier(value) },
      request: async (action, input) => {
        try {
          return (await api<{ value: Record<string, unknown> }>('/action',
            { action, input, revision: data.revision }, signal)).value
        } catch (cause) {
          if (!signal.aborted && denied(cause)) onDenied(cause)
          throw new Error(message(cause, '模型操作失败'))
        }
      },
    }, {
      row, groups, onValidityChange: setValid,
      revealApiKey: canReveal ? async (provider, requestSignal) => {
        const pending = AbortSignal.any([signal, requestSignal])
        try {
          const { value } = await api<{ value: { apiKey: string } }>('/action',
            { action: 'revealApiKey', input: { provider }, revision: data.revision }, pending)
          if (!value?.apiKey) throw new Error()
          return value.apiKey
        } catch (cause) {
          if (!pending.aborted) {
            if (denied(cause)) onDenied(cause)
            else setError(message(cause, '无法查看已保存的密钥，请刷新后再试。'))
          }
          throw cause
        }
      } : undefined,
    })
    form.current = mounted
    return () => {
      controller.abort()
      form.current = null
      mounted.dispose()
    }
  }, [canReveal, data, groups, row])

  async function submit() {
    const mounted = form.current
    if (!mounted || !supplier || !valid || locked) return
    setError('')
    try {
      await mounted.flush()
      if (form.current !== mounted) return
      const input = mounted.read()
      mounted.setDisabled(true)
      await onSave({ ...input, setupProvider: supplier.selected })
    } catch (cause) {
      if (form.current === mounted) setError(message(cause, '保存失败'))
    } finally {
      if (form.current === mounted) mounted.setDisabled(false)
    }
  }

  const wrongSupplier = row && supplier && row.provider !== supplier.selected
  return <Modal open title={row ? '编辑模型' : '创建模型'} closeLabel="关闭" onClose={onClose}
    className={styles.dialog} footer={<>
      <button type="button" className={styles.secondary} disabled={busy} onClick={onClose}>取消</button>
      <button type="button" className={styles.primary} disabled={locked || !valid || !supplier || wrongSupplier}
        onClick={() => void submit()}>保存</button>
    </>}>
    <div className={styles.editor}>
      <div className={styles.provider}>
        {row ? <strong>{row.supplier}</strong> : supplier && <SupplierChoice supplier={supplier} disabled={locked} />}
      </div>
      <div className={formStyles.settingsBody} ref={element} hidden={!!wrongSupplier} />
      {(error || wrongSupplier) && <p role="alert" className={styles.error}>{error || '该供应商已不可用，请刷新模型列表。'}</p>}
    </div>
  </Modal>
}
