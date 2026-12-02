import { useState, type MouseEvent, type ReactNode } from 'react'
import { Button, IconCloseOutlineRegular, Modal, Toast, Tooltip, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'

export function InspectionDialog({ title, onClose, className, children }: {
  title: string
  onClose: () => void
  className?: string
  children: ReactNode
}) {
  return <Modal open headless title={title} onClose={onClose} backdropBlur={false}
    className={className ? `dshDbResultDialog ${className}` : 'dshDbResultDialog'}>
    <div className="dshDbInspectionHeader">
      <h2>{title}</h2>
      <Button type="button" size="sm" variant="ghost" className="dshDbInspectionClose" aria-label="关闭" data-modal-autofocus onClick={onClose}
        icon={<IconCloseOutlineRegular size={16} aria-hidden="true" />} />
    </div>
    {children}
  </Modal>
}

export function PreviewCell({ value, onCopy }: { value: string | null; onCopy: (ok: boolean) => void }) {
  const text = value ?? 'NULL'
  function selectAndCopy(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault()
    const target = event.currentTarget
    const completion = writeClipboard(text)
    target.focus({ preventScroll: true })
    const selection = window.getSelection()
    if (selection) {
      const range = document.createRange()
      range.selectNodeContents(target)
      selection.removeAllRanges()
      selection.addRange(range)
    }
    void completion.then(onCopy)
  }

  const cell = <button type="button" className={`dshDbInspectionValue${value === null ? ' dshDbInspectionNull' : ''}`}
    onDoubleClick={selectAndCopy}><span>{text}</span></button>
  return value ? <Tooltip label={value} side="bottom" portal openOnClick onlyWhenClipped={!value.includes('\n')}
    maxWidth={560}>{cell}</Tooltip> : cell
}

export function usePreviewCopyNotice() {
  const [copyNotice, setCopyNotice] = useState<{ ok: boolean; sequence: number } | null>(null)
  function reportCopy(ok: boolean) {
    setCopyNotice(previous => ({ ok, sequence: (previous?.sequence ?? 0) + 1 }))
  }

  const notice = copyNotice && <Toast key={copyNotice.sequence} text={copyNotice.ok ? '已复制' : '复制失败'}
    tone={copyNotice.ok ? 'success' : undefined} onDone={() => setCopyNotice(null)} />
  return { reportCopy, notice }
}
