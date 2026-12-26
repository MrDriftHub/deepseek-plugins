import type { Access, List, Run, Replay } from '../../shared/api'
import { Cell, Menu } from '../../shared/Controls'
import type { Translate } from '../../shared/locales'
import { date, percent, scopeName, RunState } from '../../shared/RunInfo'

const average = (run: Run) => run.average == null ? '—' : run.average + ' ms'
const title = (t: Translate, run: Run) => [t(run.strategy), t(run.mode), ...(run.rerank ? [t('rerank')] : []), 'Top ' + run.limit].join(' · ')

type Open = (dialog:
  | { kind: 'run'; source: { task: Run; action: Replay } }
  | { kind: 'cancel' | 'removeRun'; task: Run }
) => void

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

export function Tasks({ t, data, open, view, access }: {
  t: Translate; data: List<Run>; access: Access; open: Open; view(id: string): void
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
        ...(access.report ? [{ label: 'viewReport' as const, act: () => view(task.id) }] : []),
        ...(access.create ? actions(task, open, !!data.active) : []),
        ...(task.status === 'running' && access.cancel
          ? [{ label: 'stop' as const, act: () => open({ kind: 'cancel', task }) }] : []),
        ...(task.status !== 'running' && access.removeRun
          ? [{ label: 'remove' as const, danger: true, act: () => open({ kind: 'removeRun', task }) }] : []),
      ]} /></td>
    </tr>)}</tbody>
  </table>
}
