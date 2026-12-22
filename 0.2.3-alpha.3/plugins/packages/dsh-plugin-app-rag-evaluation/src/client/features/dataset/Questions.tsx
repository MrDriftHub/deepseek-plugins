import type { List, Question } from '../../shared/api'
import { Menu } from '../../shared/Controls'
import type { Translate } from '../../shared/locales'
import { ReferenceCells } from '../../shared/ReferenceCells'

export function Questions({ t, data, open, editable }: { t: Translate; editable: boolean; data: List<Question>; open(dialog: { kind: 'save' | 'remove'; row: Question }): void }) {
  return <table className="re-questions">
    <thead><tr><th>{t('query')}</th><th>{t('library')}</th><th>{t('document')}</th><th>{t('expected')}</th>{editable && <th>{t('actions')}</th>}</tr></thead>
    <tbody>{data.items.map(row => <tr key={row.id}>
      <ReferenceCells t={t} row={row} />
      {editable && <td><Menu t={t} name={row.query} options={[
        { label: 'edit', act: () => open({ kind: 'save', row }) },
        { label: 'remove', danger: true, act: () => open({ kind: 'remove', row }) },
      ]} /></td>}
    </tr>)}</tbody>
  </table>
}
