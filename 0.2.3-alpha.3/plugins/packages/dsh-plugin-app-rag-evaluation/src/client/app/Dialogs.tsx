import type { FormEvent } from 'react'
import type { Boot, Question, Replay, Run } from '../shared/api'
import { Icon } from '../shared/Controls'
import { useDialog, type DialogProps } from '../shared/useDialog'
import { Edit } from '../features/dataset/Edit'
import { Generate } from '../features/dataset/Generate'
import type { Generation } from '../features/dataset/useGeneration'
import { Launch } from '../features/tasks/Launch'

export type DialogState =
  | { kind: 'save'; row?: Question }
  | { kind: 'generate' }
  | { kind: 'run'; source?: { task: Run; action: Replay } }
  | { kind: 'remove'; row: Question }
  | { kind: 'cancel' | 'removeRun'; task: Run }

interface Props extends Boot, Omit<DialogProps, 'success'> {
  dialog: DialogState
  counts: Record<string, number>
  batch: Generation
  success(kind: DialogState['kind'], id?: string): void
}

export function Dialog({ t, close, notify, success, dialog, libraries, counts, config, batch }: Props) {
  const props = { t, close, notify, success: (id?: string) => success(dialog.kind, id) }
  switch (dialog.kind) {
    case 'save': return <Edit {...props} libraries={libraries} row={dialog.row} />
    case 'generate': return <Generate {...props} libraries={libraries} batch={batch} />
    case 'run': return 'mode' in config && <Launch {...props} libraries={libraries} counts={counts} config={config} source={dialog.source} />
    default: return <Confirm {...props} dialog={dialog} />
  }
}

function Confirm({ dialog, ...props }: DialogProps & {
  dialog: Exclude<DialogState, { kind: 'save' | 'generate' | 'run' }>
}) {
  const { t, close } = props
  const { id, form, busy, send, trap } = useDialog(props)
  const stop = dialog.kind === 'cancel'
  function submit(e: FormEvent) {
    e.preventDefault()
    const body = dialog.kind === 'remove'
      ? { action: dialog.kind, id: dialog.row.id, revision: dialog.row.revision }
      : { action: dialog.kind, runId: dialog.task.id }
    void send(body, stop ? 'stopFailed' : 'deleteFailed')
  }
  return <div className="re-shade" onMouseDown={e => { if (e.target === e.currentTarget && !busy) close() }}>
    <form role="dialog" aria-modal="true" aria-labelledby={id} className="re-dialog" ref={form}
      onSubmit={submit} onKeyDown={trap} aria-busy={busy}>
      <header><h2 id={id}>{t(dialog.kind === 'remove' ? 'removeQ' : stop ? 'stopTask' : 'removeTask')}</h2>
        <button type="button" aria-label={t('close')} className="re-icon" disabled={busy} onClick={close}><Icon name="close" /></button>
      </header>
      {dialog.kind === 'remove' && <p className="re-confirm">{dialog.row.query}</p>}
      <p>{t(dialog.kind === 'remove' ? 'removeHint' : stop ? 'stopHint' : 'removeTaskHint')}</p>
      <div className="re-buttons">
        <button type="button" data-cancel="" disabled={busy} onClick={close}>{t('cancel')}</button>
        <button type="submit" className={stop ? 're-primary' : 're-remove'} disabled={busy}>{t(stop ? 'stop' : 'remove')}</button>
      </div>
    </form>
  </div>
}
