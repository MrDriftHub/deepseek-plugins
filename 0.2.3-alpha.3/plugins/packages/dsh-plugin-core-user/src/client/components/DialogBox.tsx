import { type ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { useWords } from '../locales/messages'
import { type Form } from '../../contracts/management'

export function DialogBox({ form, title, children, confirm, disabled, submit, danger, wide, selection, note }: {
  form: Form; title: string; children: ReactNode; confirm?: string; disabled?: boolean
  submit(): void; danger?: boolean; wide?: boolean; selection?: boolean; note?: string
}) {
  const l = useWords()
  return <Modal open title={title} closeLabel={l.close} onClose={() => { if (!form.busy) form.close() }}
    className={'cu-modal' + (wide ? ' cu-wide' : selection ? ' cu-selection' : '')} contentClassName="cu-body"
    footer={<>{(form.error || note) && <span role={form.error?'alert':undefined} className="cu-note">{form.error || note}</span>}
      <Button disabled={form.busy} variant="outline" onClick={form.close}>{l.back}</Button>
      <Button variant="primary" className={danger ? 'cu-danger' : undefined}
        disabled={disabled || form.busy} onClick={submit}>{confirm ?? l.save}</Button></>}>
    <fieldset className="cu-fields" disabled={form.busy}>{children}</fieldset>
  </Modal>
}
