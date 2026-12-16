/** Global configuration entry. Ordinary users never gain configuration authority from a Client slot. */
import type { Context } from '@deepseek-ai/cordis'
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent, ReactElement } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ConfigurationFormSupplier } from './contracts.js'
import { mount } from './configuration-form.tsx'
import type { MountedModelsForm } from './configuration-form.tsx'
import { SettingsApiError } from './operation.js'
import { AUTHORIZATION_SERVICE, canManageGlobalModels, createPermissionStore } from './client/permission.ts'
import styles from './client/ModelsSection.module.css'
import { ModelLoadState } from './client/ModelLoadState.tsx'
import { useModelFormToast } from './client/form-toast.tsx'
import { PublishedModels } from './client/PublishedModels.tsx'
import type { CatalogGroup } from './native-models.js'

interface SettingsData {
  revision: string
  values: Record<string, unknown>
}

const apiRoot = '/system/api/models/v1'
const messages: Readonly<Record<string, string>> = {
  MODEL_CONFIGURATION_CHANGED: '模型配置已更新，请重新打开设置。',
  MODEL_NOT_LISTED: '该模型已不在列表中。',
  MODEL_CREDENTIAL_REENTER_REQUIRED: '服务地址已修改，请重新输入该供应商的 API 密钥。',
  MODEL_KEY_REQUIRED: '请填写所选供应商的 API 密钥。',
  MODEL_KEY_INVALID: 'API 密钥格式不正确。',
  OLLAMA_CHAT_REQUIRED: '请选择支持对话的 Ollama 模型。',
  OLLAMA_TOOLS_UNSUPPORTED: '所选模型不支持工具调用。',
  OLLAMA_THINKING_UNSUPPORTED: '所选模型不支持思考。',
  OLLAMA_UNAVAILABLE: '无法连接 Ollama 服务。',
  OLLAMA_CONTEXT_INVALID: '请检查模型的上下文窗口和最大输出。',
  MODEL_URL_INVALID: 'API 地址格式不正确。',
  MODEL_TRANSPORT_UNSUPPORTED: '当前配置使用了模型代理尚未支持的协议。',
  MODEL_DISCOVERY_UNSUPPORTED: '此供应商不支持读取模型列表，请手动输入模型 ID。',
  MODEL_LISTING_INVALID: '无法读取有效的模型列表，请检查 API 地址与密钥。',
  MODEL_GENERATION_FAILED: '模型验证未返回可用结果，请检查模型 ID 和服务状态。',
  MODEL_OPERATION_FAILED: '无法连接模型服务，请检查 API 地址、密钥与模型。',
  MODEL_SETTINGS_UNAVAILABLE: '模型配置服务暂不可用',
}

async function api<T>(path: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(apiRoot + path, { credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal, ...(data === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }) })
  const result = await response.json().catch(() => { throw new SettingsApiError(response.status, 'CONFIGURATION_RESPONSE_INVALID') })
  if (!response.ok) throw new SettingsApiError(response.status, result.error?.code || 'CONFIGURATION_FAILED')
  return result
}
function settingsData(data: SettingsData): SettingsData {
  if (!data || typeof data.revision !== 'string' || !data.values || typeof data.values !== 'object' || Array.isArray(data.values)) {
    throw new Error('CONFIGURATION_RESPONSE_INVALID')
  }
  return data
}
function message(error: unknown, fallback: string): string {
  const code = error instanceof Error ? error.message : ''
  return Object.hasOwn(messages, code) ? messages[code]! : /[\u3400-\u9fff]/.test(code) ? code : fallback
}

function SupplierChoice({ supplier, disabled }: { supplier: ConfigurationFormSupplier; disabled: boolean }): ReactElement | null {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const visible = open && !disabled
  const selected = supplier.options.find(option => option.id === supplier.selected)
  useEffect(() => {
    if (!visible) return
    menu.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus()
    const document = anchor.current?.ownerDocument
    const dismiss = (event: PointerEvent) => {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false)
    }
    document?.addEventListener('pointerdown', dismiss)
    return () => document?.removeEventListener('pointerdown', dismiss)
  }, [visible])
  useEffect(() => { if (disabled) setOpen(false) }, [disabled])
  function close() { setOpen(false); trigger.current?.focus() }
  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return
    if (event.key === 'Escape' && visible) {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (!visible) { setOpen(true); return }
    const options = Array.from(menu.current?.querySelectorAll('button') ?? [])
    const index = options.indexOf(event.target as HTMLButtonElement)
    options[(index + (event.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length]?.focus()
  }
  if (!selected) return null
  const label = supplier.label ?? '供应商'
  return <div ref={anchor} className={styles['settingsChoice']} onKeyDown={keyboard}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <button ref={trigger} className={styles['secondaryButton']} type="button" aria-label={label + '：' + selected.title}
      aria-haspopup="listbox" aria-controls={visible ? menuId : undefined} aria-expanded={visible} disabled={disabled}
      onClick={() => setOpen(value => !value)}>
      <span>{selected.title}</span><span className={styles['settingsChoiceChevron']} aria-hidden="true" />
    </button>
    {visible && <div ref={menu} id={menuId} className={styles['settingsChoiceOptions']} role="listbox" aria-label={label}>
      {supplier.options.map(option => <button key={option.id} type="button" role="option" aria-selected={option.id === supplier.selected} tabIndex={-1}
        onClick={() => { close(); supplier.select(option.id) }}>{option.title}</button>)}
    </div>}
  </div>
}

function Models(): ReactElement {
  const element = useRef<HTMLDivElement>(null), form = useRef<MountedModelsForm | null>(null)
  const write = useRef<AbortController>()
  const selected = useRef<string>()
  const [data, setData] = useState<SettingsData>()
  const [supplier, setSupplier] = useState<ConfigurationFormSupplier>()
  const [busy, setBusy] = useState(false), [ownerBusy, setOwnerBusy] = useState(false), [error, setError] = useState('')
  const [toast, notify] = useModelFormToast()
  const [groups, setGroups] = useState<CatalogGroup[]>()
  const [listError, setListError] = useState('')
  useEffect(() => {
    if (!data) return
    const controller = new AbortController()
    setListError('')
    void api<{ value: { groups: CatalogGroup[] } }>('/action',
      { action: 'listModels', revision: data.revision, input: {} }, controller.signal)
      .then(({ value }) => {
        if (!controller.signal.aborted) setGroups(value.groups)
      }).catch(error => {
        if (controller.signal.aborted) return
        if (error instanceof SettingsApiError && [401, 403].includes(error.status)) {
          setData(undefined)
          setError('无权访问设置')
        } else setListError(message(error, '模型列表加载失败'))
      })
    return () => controller.abort()
  }, [data])
  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      const current = settingsData(await api<SettingsData>('', undefined, controller.signal))
      if (controller.signal.aborted) return
      setData(current)
    })().catch(error => {
      if (!controller.signal.aborted) setError(error instanceof SettingsApiError && [401, 403].includes(error.status) ? '无权访问设置' : '页面加载失败')
    })
    return () => { controller.abort(); write.current?.abort() }
  }, [])
  useEffect(() => {
    if (!data || !element.current) return
    let closed = false
    const controller = new AbortController()
    const mounted = mount(element.current, {
      values: { ...data.values, ...(selected.current ? { setupProvider: selected.current } : {}) },
      presentation: 'settings', hasPageHeading: true, disabled: false, changed: () => {}, onBusyChange: value => { if (!closed) setOwnerBusy(value) },
      onSupplierChange: value => {
        if (closed) return
        if (value) selected.current = value.selected
        setSupplier(value)
      },
      request: async (action, input) => {
        try { return (await api<{ value: Record<string, unknown> }>('/action', { action, input, revision: data.revision }, controller.signal)).value }
        catch (error) {
          if (!closed && error instanceof SettingsApiError && [401, 403].includes(error.status)) {
            setError('无权访问设置')
            setData(undefined)
          }
          if (error instanceof SettingsApiError) throw new Error(message(error, '模型操作失败'))
          throw error
        }
      },
    })
    form.current = mounted
    return () => {
      closed = true
      controller.abort()
      form.current = null
      mounted.dispose()
    }
  }, [data])
  async function save(removeModel?: { provider: string; id: string }): Promise<void> {
    const mounted = form.current
    if (write.current || ownerBusy || !mounted || !data) return
    if (removeModel && mounted.hasChanges()) {
      notify('请先保存模型配置，再删除模型。')
      return
    }
    const controller = write.current = new AbortController()
    setBusy(true)
    notify()
    let applied = false
    try {
      if (!removeModel) await mounted.flush()
      const input = removeModel ? { removeModel }
        : { ...mounted.read(), ...(selected.current ? { setupProvider: selected.current } : {}) }
      mounted.setDisabled(true)
      const result = settingsData(await api<SettingsData>('', { input, revision: data.revision }, controller.signal))
      controller.signal.throwIfAborted()
      applied = true
      setData(result)
      if (removeModel) {
        setGroups(current => current?.map(group => group.provider !== removeModel.provider ? group
          : { ...group, models: group.models.filter(model => model.id !== removeModel.id) }).filter(group => group.models.length))
      } else setGroups(undefined)
      notify(removeModel ? '删除成功' : '保存成功', 'success')
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof SettingsApiError && [401, 403].includes(error.status)) {
        setData(undefined)
        setError('无权访问设置')
      } else {
        notify(message(error, removeModel ? '删除失败' : '保存失败'))
      }
    } finally {
      write.current = undefined
      if (!controller.signal.aborted) {
        setBusy(false)
        if (!applied && form.current === mounted) mounted.setDisabled(false)
      }
    }
  }
  const locked = busy || ownerBusy
  return <section className={styles['settingsForm']}>
    {toast}
    {!data && <ModelLoadState label="正在加载提供商…" error={error} />}
    <div className={styles['settingsBody']}>
      <div ref={element} />
      {data && <PublishedModels groups={groups} error={listError} locked={locked || !supplier}
        select={(provider, id) => supplier?.select(provider, id)}
        remove={(provider, id) => void save({ provider, id })} />}
    </div>
    {data && <div className={styles['settingsActions']}>
      {supplier && <SupplierChoice supplier={supplier} disabled={!data || locked} />}
      <button className={styles['primaryButton']} type="button" disabled={!data || !supplier || locked}
        aria-busy={locked} onClick={() => { void save() }}>保存</button>
    </div>}
  </section>
}
export const inject = ['slots', 'locale']

/**
 * Contribute the global Models page only while the connected account may
 * manage global model configuration.
 *
 * The shared session state gates the slot. Model HTTP operations each check
 * the current authority on the platform.
 * @param ctx - client plugin context.
 */
export function apply(ctx: Context): void {
  ctx.inject([AUTHORIZATION_SERVICE], active => {
    const permission = createPermissionStore(active)
    let release: (() => void) | undefined
    const sync = (): void => {
      if (!canManageGlobalModels(permission.getSnapshot())) {
        release?.()
        release = undefined
      } else {
        release ??= active.slots.inject('settings.section', () =>
          active.slots.register({ name: 'settings.section', id: 'models', order: 10, label: () => '模型' }, Models))
      }
    }
    active.effect(() => {
      const stop = permission.subscribe(sync)
      sync()
      return () => { stop(); release?.(); permission.dispose() }
    }, 'model-settings: administrator section lifetime')
  })
}
