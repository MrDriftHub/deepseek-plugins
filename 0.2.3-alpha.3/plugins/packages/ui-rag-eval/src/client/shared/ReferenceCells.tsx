import type { Outcome, Question } from './api'
import { Cell } from './Controls'
import type { Translate } from './locales'

export function ReferenceCells({ t, row }: { t: Translate; row: Question | Outcome }) {
  return <>
    <td><Cell text={row.query || t('restricted')} strong /></td>
    <td data-label={t('library')}><Cell text={row.library || '—'} /></td>
    <td data-label={t('document')}>{row.document ? <Cell text={row.document} icon /> : <span className="re-note">{t('missing')}</span>}</td>
    <td data-label={t('expected')}><Cell text={row.expected || '—'} /></td>
  </>
}
