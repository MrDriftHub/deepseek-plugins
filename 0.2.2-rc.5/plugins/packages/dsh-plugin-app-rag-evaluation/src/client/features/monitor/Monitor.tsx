import { useMemo, useState } from 'react'
import type { MonitorTab, MonitorScope } from '../../shared/api'
import { Icon, Metric, Pager, Select } from '../../shared/Controls'
import type { Translate } from '../../shared/locales'
import { monitorKey, readSourceKey } from '../../shared/monitor-locales'
import { ActivityTable, duration } from './ActivityTable'
import { kinds, periods, readSources, statuses, useRecords, type Query, type Report } from './events'

function Metrics({ t, summary }: { t: Translate; summary: Report['summary'] }) {
  const { total, success, degraded, failed, averageMs, p95Ms } = summary
  const rate = total ? ((success + degraded) * 100 / total).toFixed(2) + '%' : null
  return <dl className="re-kpis re-monitor-kpis" data-failed={failed > 0 || undefined}>
    <Metric icon="list" label={t('monitorTotal')} value={total.toLocaleString()} />
    <Metric icon="yes" label={t('monitorRate')} value={rate} hint={t('monitorRateHint')} />
    <Metric icon="watch" label={t('average')} value={total ? duration(averageMs) : null} />
    <Metric icon="history" label={t('monitorP95')} value={total ? duration(p95Ms) : null} hint={t('monitorP95Hint')} />
    <Metric icon="no" label={t('monitorFailed')} value={failed.toLocaleString()} />
  </dl>
}

export function useMonitor(t: Translate, tab: MonitorTab | undefined, scope?: MonitorScope) {
  const [selected, select] = useState('')
  const [filters, setFilters] = useState<Query>({
    kind: 'search', window: '24h', status: 'all', source: 'all', page: 1, pageSize: 50,
  })
  const global = scope?.global === true
  const libraries = scope?.libraries ?? []
  const libraryId = libraries.find(lib => lib.id === selected)?.id ?? (global ? '' : libraries[0]?.id)
  const request = useMemo(() => {
    if (!tab || (!global && !libraryId)) return
    const kind = kinds[tab]
    const query: Query = filters.kind === kind ? filters : { ...filters, kind, status: 'all', page: 1 }
    return { query, libraryId, global }
  }, [tab, libraryId, global, filters])
  const { data, displayed, error, pending } = useRecords(request)
  if (!tab || !request) return { pending: false, switching: false, error: tab ? 'monitorDenied' as const : undefined }

  const { query } = request
  const change = (patch: Partial<Query>) => setFilters({ ...query, page: 1, ...patch })
  const actions = <button type="button" className="re-primary" disabled={pending}
    onClick={() => change({ page: data?.page ?? query.page })}>
    <Icon name="refresh" />{t('monitorRefresh')}
  </button>
  const controls = <div className="re-controls re-monitor-controls" data-reading={query.kind === 'read' || undefined}>
    <Select icon="book" label={t('library')} value={libraryId} onChange={id => { select(id); change({}) }}
      options={global ? [{ id: '', name: t('allLibs') }, ...libraries] : libraries} />
    {query.kind === 'read' && <Select<Query['source']> icon="layers" label={t('monitorSource')} value={query.source}
      onChange={source => change({ source })}
      options={[{ id: 'all', name: t('monitorAllSources') }, ...readSources.map(id => ({ id, name: t(readSourceKey(id)) }))]} />}
    <Select<Query['status']> icon="list" label={t('monitorStatus')} value={query.status}
      onChange={status => change({ status })}
      options={[{ id: 'all', name: t('monitorAll') }, ...statuses
        .filter(status => status !== 'degraded' || query.kind !== 'index')
        .map(id => ({ id, name: t(monitorKey(id)) + (data ? ' (' + data.summary[id] + ')' : '') }))]} />
    <Select<Query['window']> icon="calendar" label={t('period')} value={query.window}
      onChange={window => change({ window })} options={periods.map(id => ({ id, name: t(monitorKey(id)) }))} />
  </div>

  const scrollKey = displayed && JSON.stringify([libraryId, displayed])
  const content = data && <>
    <Metrics t={t} summary={data.summary} />
    {!data.events.length ?
      <div className="re-empty" role="status">{t(data.summary.total ? 'monitorNone' : 'monitorEmpty')}</div> :
      <div className="re-scroll" aria-disabled={pending || undefined}>
        <ActivityTable key={scrollKey} t={t} kind={query.kind} label={t(tab)} items={data.events} />
      </div>}
    {data.total > 0 && <Pager t={t} total={data.total} page={data.page} size={data.pageSize}
      to={page => change({ page })} resize={pageSize => change({ pageSize })} />}
  </>
  return { controls, actions, content, pending, switching: pending && !data, error, scrollKey, scopeKey: libraryId }
}
