import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Button, IconUploadOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { LocaleNamespaceMap, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ChangeResult } from '@deepseek-ai/dsh-api-remotes/client'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'workspace.plugin-upload': keyof typeof zh }
}

export const NS_UPLOAD = 'workspace.plugin-upload'
export const zh = {
  title: '上传插件构建包', archive: '插件构建包', choose: '选择文件', hint: '支持粘贴或拖放 .tgz 文件',
  replace: '重新选择', submit: '安装', installing: '安装中…', close: '关闭',
  invalid: '请选择一个有效的 .tgz 构建包。', tooLarge: '构建包超过服务器的上传上限。',
  failure: '插件安装失败。', denied: '当前会话无法安装插件。', pending: '变更已保存，重启平台服务后生效。', applied: '插件已安装。',
} as const
export const en: Record<keyof typeof zh, string> = {
  title: 'Upload plugin archive', archive: 'Plugin archive', choose: 'Choose file', hint: 'Paste or drop a .tgz file here',
  replace: 'Change file', submit: 'Install', installing: 'Installing…', close: 'Close',
  invalid: 'Choose one valid .tgz archive.', tooLarge: 'The archive exceeds the server’s upload limit.',
  failure: 'Plugin installation failed.', denied: 'This session cannot install plugins.', pending: 'Changes saved. Restart the platform service to apply them.', applied: 'Plugin installed.',
}
type Translate = PropsLocale<keyof Pick<LocaleNamespaceMap, typeof NS_UPLOAD>>['t']

export async function encodePluginArchive(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768))
  }
  return btoa(binary)
}

export function ArchiveUpload({ t, onClose, onUploaded, onDenied, onNotice }: {
  t: Translate; onClose: () => void; onUploaded: () => void; onDenied: () => void
  onNotice: (text: string, tone?: 'success') => void
}): ReactNode {
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState<File>()
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const formId = useId()
  const operation = useRef<AbortController>()
  useEffect(() => () => { operation.current?.abort() }, [])
  const chooseFiles = useCallback((files: readonly File[]) => {
    if (operation.current) return
    const next = files[0]
    if (files.length !== 1 || !next?.size || !next.name.toLowerCase().endsWith('.tgz')) {
      onNotice(t('invalid'))
      return
    }
    setFile(next)
  }, [onNotice, t])
  useEffect(() => {
    const dialog = input.current?.closest('[role="dialog"]')
    const paste = (event: ClipboardEvent): void => {
      if (event.defaultPrevented || !event.clipboardData || !(event.target instanceof Node)
        || (event.target !== document.body && !dialog?.contains(event.target))) return
      const transfer = event.clipboardData
      const files = Array.from(transfer.files ?? [])
      if (files.length === 0) for (const item of Array.from(transfer.items ?? [])) {
        const candidate = item.kind === 'file' ? item.getAsFile() : null
        if (candidate) files.push(candidate)
      }
      if (files.length === 0) return
      event.preventDefault()
      chooseFiles(files)
    }
    document.addEventListener('paste', paste)
    return () => { document.removeEventListener('paste', paste) }
  }, [chooseFiles])
  const upload = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (operation.current || !file) return
    const current = operation.current = new AbortController()
    setBusy(true)
    try {
      const archive = await encodePluginArchive(file)
      if (current.signal.aborted) return
      const response = await fetch('/system/api/plugins', {
        method: 'POST', credentials: 'same-origin', redirect: 'error', signal: current.signal,
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'upload', archive }),
      })
      if (response.status === 401 || response.status === 403) {
        if (!current.signal.aborted) {
          onNotice(t('denied'))
          onDenied()
        }
        return
      }
      const value = await response.json().catch(() => undefined) as {
        result?: ChangeResult
      } | undefined
      if (current.signal.aborted) return
      const result = value?.result
      if (response.ok && (result?.application === 'applied' || result?.application === 'restart-required')) {
        if (result.application === 'applied') onNotice(t('applied'), 'success')
        else onNotice(t('pending'))
        onClose()
        onUploaded()
      } else {
        onNotice(t(response.status === 413 ? 'tooLarge' : 'failure'))
      }
    } catch {
      if (!current.signal.aborted) onNotice(t('failure'))
    } finally {
      operation.current = undefined
      if (!current.signal.aborted) setBusy(false)
    }
  }
  return <Modal open title={t('title')} onClose={() => { if (!operation.current) onClose() }} closeLabel={t('close')}
    footer={<Button type="submit" form={formId} variant="primary" disabled={busy || !file} aria-busy={busy}>
      {t(busy ? 'installing' : 'submit')}
    </Button>}>
    <form id={formId} onSubmit={upload}>
      <input ref={input} hidden name="archive" type="file" aria-label={t('archive')} accept=".tgz" disabled={busy}
        onChange={event => {
          const files = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          if (files.length) chooseFiles(files)
        }} />
      <button type="button" className="dsh-platform-plugin-upload-picker" data-modal-autofocus
        data-selected={file ? 'true' : undefined} data-dragging={dragging ? 'true' : undefined} disabled={busy}
        onClick={() => input.current?.click()}
        onDragOver={event => {
          event.preventDefault()
          const acceptsFiles = !operation.current && event.dataTransfer.types.includes('Files')
          event.dataTransfer.dropEffect = acceptsFiles ? 'copy' : 'none'
          setDragging(acceptsFiles)
        }}
        onDragLeave={event => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
        }}
        onDrop={event => {
          event.preventDefault()
          setDragging(false)
          chooseFiles(Array.from(event.dataTransfer.files))
        }}>
        <span className="dsh-platform-plugin-upload-icon"><IconUploadOutlineRegular size={18} aria-hidden="true" /></span>
        {file ? <><span className="dsh-platform-plugin-upload-name" title={file.name}>{file.name}</span>
          <span className="dsh-platform-plugin-upload-secondary">{t('replace')}</span></>
          : <><span>{t('choose')}</span><span className="dsh-platform-plugin-upload-secondary">{t('hint')}</span></>}
      </button>
    </form>
  </Modal>
}
