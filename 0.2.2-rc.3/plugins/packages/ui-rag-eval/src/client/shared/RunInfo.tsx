import type { Run, Scope } from './api'
import type { Translate } from './locales'

const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
})
export const date = (stamp: number) => dateFormat.format(stamp)

export const percent = (run: Run) => run.rate == null ? '—' : (run.rate * 100).toFixed(2) + '%'

export function scopeName(t: Translate, scope: Scope, detailed = false) {
  if (scope.kind === 'enabled' && !detailed) return t('all')
  const names = scope.libraries.map(lib => lib.name)
  if (scope.unavailable) names.push(t('unavailableCount', { count: scope.unavailable }))
  return (scope.kind === 'enabled' ? t('allEnabled') + ' · ' : '') + names.join('、')
}

export function RunState({ t, task }: { t: Translate; task: Run }) {
  if (task.status === 'completed' && !task.degraded) return null
  return <small className={task.errors || task.status === 'failed' ? 're-danger' : 're-note'}>
    {task.status !== 'completed' && t(task.status)}
    {!!task.degraded && <span data-re-tip={t('degradedHint')}> {t('degraded')} {task.degraded}</span>}
  </small>
}
