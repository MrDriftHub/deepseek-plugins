/** One complete official Models UI for setup and global administration, backed only by the configuration owner. */
import { createElement, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import type { FormValues, MountedConfigurationForm, MountConfigurationForm } from '../../contracts/configuration.js'
import { ModelsSection } from './ModelsSection.tsx'
import type { ModelsSectionProps } from './ModelsSection.tsx'
import { createModelDraftAdapter } from './draft-adapter.ts'
import type { ModelsSettingsState } from '../state/store.ts'
import { EditorDraftContext } from './editor-drafts.tsx'
import type { EditorDraftRegistry, RegisteredEditor, ModelSelection } from './editor-drafts.tsx'
import { en, zh } from '../i18n/locales.ts'
import { installModelFormStyle } from './form-style.ts'
import { installModelIconSprite } from './icon-sprite.ts'
import { DEEPSEEK_PROVIDER } from '../../contracts/identity.js'

export interface MountedModelsForm extends MountedConfigurationForm {
  flush(): Promise<void>
  readDraft(): FormValues
  hasChanges(): boolean
}
/** The host awaits flush before read; no editor commits to global storage until the owner's Next/Save. */
export const mount = (container: Parameters<MountConfigurationForm>[0], context: Parameters<MountConfigurationForm>[1], selection?: ModelSelection): MountedModelsForm => {
  const adapter = createModelDraftAdapter(context), document = container.ownerDocument, restoreStyle = installModelFormStyle(document), restoreIcons = installModelIconSprite(document)
  const compactSetup = context.presentation === 'setup' || context.presentation === 'settings'
  const initial = JSON.stringify(adapter.read())
  let setupProvider = typeof context.draft?.setupSelection === 'string' ? context.draft.setupSelection
    : typeof context.values.setupProvider === 'string' ? context.values.setupProvider : DEEPSEEK_PROVIDER
  const element = document.createElement('div'), fieldset = document.createElement('fieldset'), surface = document.createElement('div')
  element.className = 'dsh-model-settings'; fieldset.append(surface); element.append(fieldset); container.append(element)
  if (compactSetup) element.dataset.presentation = 'setup'
  fieldset.disabled = context.disabled
  const root = createRoot(surface), editors = new Map<string, () => RegisteredEditor>()
  let disposed = false, flushing = false, applying: Promise<void> | undefined
  const active = (): RegisteredEditor[] => [...editors.values()].map(read => read()).filter(value => value.visible())
  const reportBusy = (): void => { if (!disposed) context.onBusyChange?.(flushing || active().some(value => value.busy) || adapter.controller.store.getSnapshot().status === 'loading') }
  const registry: EditorDraftRegistry = {
    selection,
    settings: context.presentation === 'settings',
    register(id, read) { editors.set(id, read); reportBusy(); return () => { editors.delete(id); reportBusy() } },
    changed() { if (!disposed) { context.changed(); reportBusy() } },
  }
  function useSnapshot<T>(selector: (value: ModelsSettingsState) => T): T {
    return selector(useSyncExternalStore(adapter.controller.store.subscribe, adapter.controller.store.getSnapshot, adapter.controller.store.getSnapshot))
  }
  const copy = document.documentElement.lang.startsWith('zh') ? zh : en
  const setupCopy: Partial<Record<keyof typeof en, string>> = compactSetup
    ? copy === zh
      ? { modelId: '输入模型 ID', fetching: '正在获取模型…', fetchNoMatches: '获取模型失败，请检查 API 地址和密钥。' }
      : { modelId: 'Enter model ID', fetching: 'Loading models…', fetchNoMatches: 'Could not load models. Check the API URL and key.' }
    : {}
  if (registry.settings) Object.assign(setupCopy, copy === zh ? {
    maxTokens: '最大输出', contextWindowPlaceholder: '默认', maxTokensPlaceholder: '默认',
    modelContextInvalid: '请输入大于 1 的整数。', modelMaxTokensInvalid: '请输入正整数。', modelCapacityInvalid: '最大输出须小于上下文窗口。',
    addModel: '添加', resetModels: '恢复默认',
  } : {
    maxTokens: 'Max output', contextWindowPlaceholder: 'Default', maxTokensPlaceholder: 'Default',
    modelContextInvalid: 'Enter an integer above 1.', modelMaxTokensInvalid: 'Enter a positive integer.',
    modelCapacityInvalid: 'Max output must be less than the context window.', addModel: 'Add',
  })
  // The widgets edit a global draft, so the credential copy should describe server persistence.
  const ownerCopy: Partial<Record<keyof typeof en, string>> = document.documentElement.lang.startsWith('zh') ? {
    apply: compactSetup ? '应用' : '确定', applying: '处理中…', keyPlaceholderFallback: '输入 API 密钥', keyPlaceholderSaved: '留空保留已保存的密钥',
    keyFallbackMissing: '尚未配置 API 密钥。', keyFallbackDetected: '已配置 API 密钥。', keyFallbackDetectedHidden: '已配置 API 密钥。', keyFallbackUnchecked: '凭据状态尚未确认。',
    keyHelp: 'API 密钥由服务端保存。留空保留已配置的密钥。', deepSeekBaseUrl: 'https://api.deepseek.com/anthropic',
    loadFailed: '无法读取模型配置，请重试。',
  } : {
    apply: compactSetup ? 'Apply' : 'Done', applying: 'Working…', keyPlaceholderFallback: 'Enter your API key', keyPlaceholderSaved: 'Leave blank to retain the saved key',
    keyFallbackMissing: 'No API key is configured.', keyFallbackDetected: 'An API key is configured.', keyFallbackDetectedHidden: 'An API key is configured.', keyFallbackUnchecked: 'Credential status has not been confirmed.',
    keyHelp: 'API keys are stored by the server. Leave blank to retain a configured key.', deepSeekBaseUrl: 'https://api.deepseek.com/anthropic',
    loadFailed: 'Could not load model settings. Try again.',
  }
  const renderSlot: ModelsSectionProps['renderSlot'] = (_name, _props, options) => options?.fallback ?? null
  const settleRender = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))
  const focusInvalid = () => {
    const field = [...surface.querySelectorAll<HTMLInputElement>('input[aria-invalid="true"]')].find(input => input.getClientRects().length > 0)
    field?.focus()
    field?.closest('[role="group"]')?.scrollIntoView({ block: 'nearest' })
  }
  const stageForSwitch = async (): Promise<boolean> => {
    // A table dialog commits only its current provider. Hidden drafts stay local.
    if (selection) return !flushing
    if (flushing) return false
    if (fieldset.disabled) return context.disabled
    const editor = active()[0]
    if (!editor || !editor.dirty || !editor.canApply) return !editor?.busy
    flushing = true; reportBusy()
    try {
      if (!await editor.apply()) throw new Error(copy === zh ? '无法保留当前模型配置，请重试。' : 'Could not keep the current model configuration. Try again.')
      await adapter.controller.load()
      await settleRender()
      return true
    } finally { flushing = false; reportBusy() }
  }
  root.render(createElement(EditorDraftContext.Provider, { value: registry }, createElement(ModelsSection, {
    controller: adapter.controller, useSnapshot, operations: adapter.operations, schema: adapter.schema,
    t: key => setupCopy[key] ?? ownerCopy[key] ?? copy[key], renderSlot, showHeading: !context.hasPageHeading, showNotices: false,
    setup: compactSetup ? {
      provider: setupProvider, stageForSwitch,
      onSupplierChange: supplier => {
        if (supplier) setupProvider = supplier.selected
        context.onSupplierChange?.(supplier)
      },
    } : undefined,
  })))
  const unsubscribe = adapter.controller.store.subscribe(reportBusy)
  void adapter.controller.load().catch(() => { reportBusy() })
  const flush = (): Promise<void> => {
    if (applying) return applying
    applying = (async () => {
      if (disposed) throw new Error('模型配置页面已关闭。')
      flushing = true; reportBusy()
      try {
        await adapter.controller.load()
        if (adapter.controller.store.getSnapshot().status !== 'ready') throw new Error('请先完成模型配置。')
        const pending = active()
        if (pending.some(value => value.busy)) throw new Error('模型列表正在读取，请稍后保存。')
        const hasProviders = Object.keys(adapter.read().sections).length > 0
        for (const editor of pending.filter(value => value.dirty || value.applyOnSave || (compactSetup && !hasProviders && value.validationMessage))) {
          if (!editor.canApply) {
            if (registry.settings) focusInvalid()
            throw new Error(compactSetup && editor.validationMessage ? editor.validationMessage : '请先完成当前模型编辑项。')
          }
          if (!await editor.apply()) throw new Error(compactSetup ? '请检查当前模型配置后重试。' : '请先完成当前模型编辑项。')
          await settleRender()
        }
        await adapter.controller.load(); await settleRender()
        if (active().some(value => value.dirty || value.busy)) throw new Error('请先完成当前模型编辑项。')
      } finally { flushing = false; applying = undefined; reportBusy() }
    })()
    return applying
  }
  return {
    flush,
    hasChanges: () => [...editors.values()].some(read => read().dirty) || JSON.stringify(adapter.read()) !== initial,
    readDraft: () => compactSetup ? { ...adapter.read(), setupSelection: setupProvider } : adapter.read(),
    read() {
      if (disposed || flushing || active().some(value => value.dirty || value.busy)) throw new Error('请先应用当前模型编辑项。')
      if (adapter.controller.store.getSnapshot().status !== 'ready') throw new Error('模型配置尚未读取完成。')
      return adapter.read()
    },
    setDisabled(value) { fieldset.disabled = value; adapter.setDisabled(value) },
    dispose() { if (disposed) return; disposed = true; unsubscribe(); root.unmount(); editors.clear(); adapter.dispose(); restoreStyle(); restoreIcons(); element.remove(); context.onBusyChange?.(false) },
  }
}
