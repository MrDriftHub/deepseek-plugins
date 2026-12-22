import type { Filter, Report } from '../../shared/api'
import { Icon, Metric, Select } from '../../shared/Controls'
import type { Translate } from '../../shared/locales'
import type { ReactNode } from 'react'
import { date, percent, scopeName, RunState } from '../../shared/RunInfo'
import { Status } from './Status'
import { ReferenceCells } from '../../shared/ReferenceCells'

function historyOptions(t: Translate, history: Report['history']) {
  const labels = history.map(run => date(run.started))
  const totals = new Map<string, number>()
  for (const label of labels) totals.set(label, (totals.get(label) ?? 0) + 1)
  const seen = new Map<string, number>()
  return history.map((run, i) => {
    const label = labels[i]
    const number = (seen.get(label) ?? 0) + 1
    seen.set(label, number)
    const suffix = totals.get(label)! > 1 ? ' · ' + number : ''
    return {
      id: run.id, name: label + suffix,
      description: [new Date(run.started).toLocaleString() + suffix, scopeName(t, run.scope, true), t(run.mode),
        'Top ' + run.limit, t(run.strategy), t('taskCount', { count: run.total })].join(' · '),
    }
  })
}

export function ReportHistory({ t, data, selected, chooseRun }: {
  t: Translate; data: Report; selected?: string; chooseRun(id: string): void
}) {
  const task = data.task
  if (!task) return null
  return <div className="re-history">
    <RunState t={t} task={task} />
    <Select icon="history" value={data.history.find(run => run.id === selected)?.id ?? task.id} label={t('history')} onChange={chooseRun}
      options={historyOptions(t, data.history)} />
  </div>
}

export function Summary({ t, data, filter, chooseFilter, children }: {
  t: Translate; data: Report; filter: Filter; chooseFilter(value: Filter): void; children: ReactNode
}) {
  const task = data.task
  if (!task) return null
  return <>
    <dl className="re-kpis re-report-kpis">
      <Metric icon="list" label={t('evaluated')} value={task.evaluated.toLocaleString('en-US')} />
      <Metric icon="yes" label={t('hitCount')} value={task.hits.toLocaleString('en-US')} />
      <Metric icon="medal" label={t('rate')} value={percent(task)} hint={t('rateHint')} />
      <Metric icon="watch" label={t('average')} value={task.average} />
    </dl>
    <div className="re-filterbar">
      <div className="re-filter">
        <button aria-pressed={filter === 'all'} onClick={() => chooseFilter('all')}>{t('all')} {task.done}</button>
        <button aria-pressed={filter === 'miss'} onClick={() => chooseFilter('miss')}>{t('miss')} {task.evaluated - task.hits}</button>
        {task.errors > 0 && <button aria-pressed={filter === 'error'} onClick={() => chooseFilter('error')}>{t('error')} {task.errors}</button>}
      </div>
      {children}
    </div>
  </>
}

export function ReportRows({ t, data, show }: { t: Translate; data: Report; show(index: number): void }) {
  return <table className="re-report">
    <thead><tr>{(['query', 'library', 'document', 'expected', 'hitState', 'latency', 'actions'] as const)
      .map(k => <th key={k}>{t(k)}</th>)}</tr></thead>
    <tbody>{data.items.map((row, i) => <tr key={i}>
      <ReferenceCells t={t} row={row} />
      <td data-label={t('hitState')}><Status t={t} row={row} /></td>
      <td data-label={t('latency')}>{row.error ? '—' : row.ms + ' ms'}</td>
      <td><button className="re-view" aria-label={t('view') + ' · ' + row.query}
        onClick={() => show((data.page - 1) * data.pageSize + i)}>{t('view')}<Icon name="next" size={13} /></button></td>
    </tr>)}</tbody>
  </table>
}
