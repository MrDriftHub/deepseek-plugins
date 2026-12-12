import type { Detail, Filter, List, Outcome, Question, Report, Replay, Run, Scope } from './api'
import { Cell, Icon, Menu, Select } from './Controls'
import type { DialogState } from './Dialogs'
import type { Translate } from './locales'
import type { ReactNode } from 'react'

const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
})
const date = (stamp: number) => dateFormat.format(stamp)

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
      description: [new Date(run.started).toLocaleString() + suffix, scopeName(t, run.scope), t(run.mode),
        'Top ' + run.limit, t(run.strategy), t('taskCount', { count: run.total })].join(' · '),
    }
  })
}
const percent = (run: Run) => run.rate == null ? '—' : (run.rate * 100).toFixed(2) + '%'
const average = (run: Run) => run.average == null ? '—' : run.average + ' ms'
const title = (t: Translate, run: Run) => [t(run.strategy), t(run.mode), ...(run.rerank ? [t('rerank')] : []), 'Top ' + run.limit].join(' · ')

function scopeName(t: Translate, scope: Scope) {
  const names = scope.libraries.map(lib => lib.name)
  if (scope.unavailable) names.push(t('unavailableCount', { count: scope.unavailable }))
  return (scope.kind === 'enabled' ? t('allEnabled') + ' · ' : '') + names.join('、')
}

function ReferenceCells({ t, row }: { t: Translate; row: Question | Outcome }) {
  return <>
    <td><Cell text={row.query || t('restricted')} strong /></td>
    <td data-label={t('library')}><Cell text={row.library || '—'} /></td>
    <td data-label={t('document')}>{row.document ? <Cell text={row.document} icon /> : <span className="re-note">{t('missing')}</span>}</td>
    <td data-label={t('expected')}><Cell text={row.expected || '—'} /></td>
  </>
}
type Open = (dialog: DialogState) => void
export function Questions({ t, data, open }: { t: Translate; data: List<Question>; open: Open }) {
  return <table className="re-questions">
    <thead><tr><th>{t('query')}</th><th>{t('library')}</th><th>{t('document')}</th><th>{t('expected')}</th><th>{t('actions')}</th></tr></thead>
    <tbody>{data.items.map(row => <tr key={row.id}>
      <ReferenceCells t={t} row={row} />
      <td><Menu t={t} name={row.query} options={[
        { label: 'edit', act: () => open({ kind: 'save', row }) },
        { label: 'remove', danger: true, act: () => open({ kind: 'remove', row }) },
      ]} /></td>
    </tr>)}</tbody>
  </table>
}

function RunState({ t, task }: { t: Translate; task: Run }) {
  if (task.status === 'completed' && !task.degraded) return null
  return <small className={task.errors || task.status === 'failed' ? 're-danger' : 're-note'}>
    {task.status !== 'completed' && t(task.status)}
    {!!task.degraded && <span data-re-tip={t('degradedHint')}> {t('degraded')} {task.degraded}</span>}
  </small>
}

function actions(task: Run, open: Open, active: boolean) {
  const choices: Replay[] = []
  if (!active && !task.scope.unavailable && task.status !== 'running') {
    choices.push('repeat')
    if (task.strategy === 'stratified' || task.strategy === 'random') choices.push('resample')
    if (task.evaluated > task.hits) choices.push('missed')
    if (task.errors) choices.push('retry')
    if (task.done < task.total) choices.push('resume')
  }
  return choices.map(action => ({ label: action, act: () => open({ kind: 'run', source: { task, action } }) }))
}

export function Tasks({ t, data, open, view }: {
  t: Translate; data: List<Run>; open: Open; view(id: string): void
}) {
  return <table className="re-tasks">
    <thead><tr>{(['task', 'scope', 'time', 'count', 'rate', 'average', 'actions'] as const)
      .map(name => <th key={name}>{t(name)}</th>)}</tr></thead>
    <tbody>{data.items.map(task => <tr key={task.id}>
      <td><Cell text={title(t, task)} strong /><RunState t={t} task={task} /></td>
      <td data-label={t('scope')}><Cell text={scopeName(t, task.scope)} /></td>
      <td data-label={t('time')}><Cell text={date(task.started)} /></td>
      <td data-label={t('count')}>{task.done !== task.total ? task.done + ' / ' : ''}{task.total}</td>
      <td data-label={t('rate')}>{percent(task)}</td>
      <td data-label={t('average')}>{average(task)}</td>
      <td><Menu t={t} name={title(t, task)} options={[
        { label: 'viewReport', act: () => view(task.id) },
        ...actions(task, open, !!data.active),
        task.status === 'running'
          ? { label: 'stop', act: () => open({ kind: 'cancel', task }) }
          : { label: 'remove', danger: true, act: () => open({ kind: 'removeRun', task }) },
      ]} /></td>
    </tr>)}</tbody>
  </table>
}

export function Summary({ t, data, filter, chooseFilter, chooseRun, children }: {
  t: Translate; data: Report; filter: Filter; chooseFilter(value: Filter): void
  chooseRun(id: string): void; children: ReactNode
}) {
  const task = data.task
  if (!task) return null
  return <>
    <section className="re-summary">
      <dl>
        <div data-re-tip={t('rateHint')}><dt>{t('rate')}</dt><dd>{percent(task)}
          <span className="re-meter"><i style={{ width: ((task.rate ?? 0) * 100) + '%' }} /></span>
        </dd></div>
        <div><dt>{t('hitCount')}</dt><dd>{task.hits} <small>/ {task.evaluated}</small></dd></div>
        <div><dt>{t('average')}</dt><dd>{task.average ?? '—'}<small> ms</small></dd></div>
      </dl>
      <div className="re-history">
        <Select icon="history" value={task.id} label={t('history')} onChange={chooseRun}
          options={historyOptions(t, data.history)} />
        <RunState t={t} task={task} />
      </div>
    </section>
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

function Status({ t, row, detail }: { t: Translate; row: Outcome; detail?: boolean }) {
  const label = row.error ? 'error' : row.rank ? 'hit' : 'miss'
  return <span className={row.rank ? '' : 're-danger'} data-re-tip={row.outside && !row.error ? t('outReason') : undefined}>
    {row.rank && detail ? t('rank', { count: row.rank }) : t(label)}
    {!!row.degraded.length && <small className="re-note" data-re-tip={t('degradedHint')}> · {t('degraded')}</small>}
  </span>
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

export function Single({ t, data, go }: { t: Translate; data: Detail; go(index: number): void }) {
  const { task, index, total, row, hits } = data
  return <>
    <div className="re-step">
      <span className="re-step-title"><Cell text={date(task.started) + ' · ' + scopeName(t, task.scope)} /></span>
      <span>{index + 1} / {total}</span>
      <button disabled={!index} onClick={() => go(index - 1)}><Icon name="previous" />{t('prevQuestion')}</button>
      <button disabled={index + 1 >= total} onClick={() => go(index + 1)}>{t('nextQuestion')}<Icon name="next" /></button>
    </div>
    <article className="re-detail" key={index}>
      <div className="re-question"><h2>{row.query || t('restricted')}</h2><Status t={t} row={row} detail /></div>
      <h3>{t('expected')}</h3>
      <section>
        <strong><Icon name="file" />{row.document || t('missing')}<small>{row.library}</small></strong>
        <p>{row.expected}</p>
      </section>
      {row.outside && !row.error && <p className="re-note">{t('outReason')}</p>}
      <h3>{t('results')} <small>{[t(task.mode), ...(task.rerank && !row.degraded.includes('rerank') ? [t('reranked')] : []),
        'Top ' + task.limit, ...(!row.error ? [row.ms + ' ms'] : [])].join(' · ')}</small></h3>
      {!!row.degraded.length && <p className="re-note">{t('stageHint')} · {row.degraded.map(stage => t(stage === 'rerank' ? 'rerank' : 'vector')).join(' / ')}</p>}
      {row.error ? <p className="re-danger">{t(row.error === 'unavailable' ? 'missing' : row.error)}</p>
        : !hits.length ? <p className="re-note">{t('emptyResults')}</p> : <ol>
          {hits.map((hit, i) => <li key={i} data-match={i + 1 === row.rank || undefined}>
            <span>{i + 1}</span>
            {hit ? <div><strong><Icon name="file" />{hit.name}<small>{hit.library}</small></strong><p>{hit.text}</p></div>
              : <span className="re-note">{t('stale')}</span>}
          </li>)}
        </ol>}
    </article>
  </>
}
