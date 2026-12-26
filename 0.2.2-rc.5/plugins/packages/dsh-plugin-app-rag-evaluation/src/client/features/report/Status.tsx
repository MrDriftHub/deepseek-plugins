import type { Outcome } from '../../shared/api'
import type { Translate } from '../../shared/locales'

export function Status({ t, row, detail }: { t: Translate; row: Outcome; detail?: boolean }) {
  const label = row.error ? 'error' : row.rank ? 'hit' : 'miss'
  return <span className={row.rank ? '' : 're-danger'} data-re-tip={row.outside && !row.error ? t('outReason') : undefined}>
    {row.rank && detail ? t('rank', { count: row.rank }) : t(label)}
    {!!row.degraded.length && <small className="re-note" data-re-tip={t('degradedHint')}> · {t('degraded')}</small>}
  </span>
}
