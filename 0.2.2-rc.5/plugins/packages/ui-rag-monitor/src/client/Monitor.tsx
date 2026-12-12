import { Fragment, useEffect, useRef, useState } from 'react'
import { NS, type Key, type Translate } from './locales'
import { fetchReport, kinds, periods, statuses, type Activity, type Kind, type Query, type Report } from './events'

type Library = Readonly<{ id: string, name: string, owned: boolean }>
export interface Action { openPage(key: string): void, library?: Library }
export interface Origin { back(): void, library?: Library }
type Access = { t: Translate, admin: boolean }

function Icon({ name }: { name: 'open' | 'refresh' | 'back' | 'next' | 'down' }) {
  const paths = {
    open: 'M2 11h4l3-7 4 13 3-8 2 2h4',
    refresh: 'M20 10a8 8 0 1 0-2 8M20 4v6h-6',
    back: 'm15 5-7 7 7 7', next: 'm9 5 7 7-7 7', down: 'm5 9 7 7 7-7',
  }
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true"><path d={paths[name]} /></svg>
}

export function Open({ t, admin, library, openPage }: Action & Access) {
  if (!admin && !library?.owned) return null
  return <button type="button" className="ragm-action" onClick={() => openPage(NS)}><Icon name="open" />{t('open')}</button>
}

const dash = '—'
const ms = (n: number) => (n > 0 && n < 0.01 ? '<0.01' : Number(n.toFixed(2))) + ' ms'
const columns: Record<Kind, Key[]> = {
  search: ['source', 'mode', 'returned'], index: ['strategy', 'chunks', 'vectors'], read: ['source', 'characters', 'hasMore'],
}
const countKeys = ['text', 'vector', 'fusion', 'rerank'] as const
const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

function Summary({ t, data }: { t: Translate, data: Report['summary'] }) {
  const { total, success, degraded, failed, averageMs, p95Ms } = data
  const rate = total ? ((success + degraded) * 100 / total).toFixed(2) + '%' : dash
  return <dl className="ragm-summary">
    <div><dt>{t('total')}</dt><dd>{total}</dd></div>
    <div title={t('rateHint')}><dt>{t('rate')}</dt><dd>{rate}</dd></div>
    <div><dt>{t('average')}</dt><dd>{total ? ms(averageMs) : dash}</dd></div>
    <div title={t('p95Hint')}><dt>{t('p95')}</dt><dd>{total ? ms(p95Ms) : dash}</dd></div>
    <div><dt>{t('failed')}</dt><dd data-alert={failed > 0 || undefined}>{failed}</dd></div>
  </dl>
}

function Details({ item, t }: { item: Activity, t: Translate }) {
  const stage = item.kind === 'index' && item.stage === 'vector' ? 'writeVector'
    : item.kind === 'index' && item.stage === 'read' ? 'original' : item.stage
  const timings = Object.entries(item.timingsMs ?? {}).filter(([, n]) => n > 0)
  const peak = Math.max(1, ...timings.map(([, n]) => n))
  return <div className="ragm-details">
    <dl>
      <div><dt>{t('request')}</dt><dd>{item.requestId}</dd></div>
      {item.kind === 'index' && <div><dt>{t('source')}</dt><dd>{t(item.source)}</dd></div>}
      {item.scope && <div><dt>{t('range')}</dt><dd>{t(item.scope)}</dd></div>}
      <div><dt>{t(item.status === 'failed' ? 'failedAt' : 'stage')}</dt><dd>{t(stage)}</dd></div>
      {!!item.degraded?.length && <div><dt>{t('fallback')}</dt><dd>{item.degraded.map(x => t(x)).join(' / ')}</dd></div>}
      {item.dimension != null && <div><dt>{t('dimension')}</dt><dd>{item.dimension}</dd></div>}
      {item.reusedChunks != null && <div><dt>{t('reused')}</dt><dd>{t(item.reusedChunks ? 'reusedYes' : 'reusedNo')}</dd></div>}
      {item.counts && <div><dt>{t('candidates')}</dt><dd>
        {countKeys.map(key => t(key) + ' ' + item.counts![key]).join(' · ')}
      </dd></div>}
    </dl>
    {!!timings.length && <div className="ragm-timings">
      <strong>{t('timings')}</strong>
      {timings.map(([key, n]) => <div key={key}>
        <span>{t(key as Key)}</span><span className="ragm-bar"><i style={{ width: n / peak * 100 + '%' }} /></span>
        <span>{ms(n)}</span>
      </div>)}
    </div>}
  </div>
}

function Row({ item, t, expanded, toggle }: { item: Activity, t: Translate, expanded: boolean, toggle(): void }) {
  const time = dateFormat.format(new Date(item.timestamp))
  const source = t(item.source)
  const cells = item.kind === 'search' ? [source, item.mode ? t(item.mode) : dash, item.counts?.returned]
    : item.kind === 'index' ? [item.strategy ? t(item.strategy) : dash, item.chunks, item.vectors]
    : [source, item.characters, item.hasMore == null ? dash : t(item.hasMore ? 'yes' : 'no')]
  return <>
    <tr className="ragm-event" onClick={toggle}>
      <td><time dateTime={item.timestamp}>{time}</time></td>
      {cells.map((value, i) => <td key={i}>{value ?? dash}</td>)}
      <td><span data-status={item.status}>{t(item.status)}</span></td>
      <td>{ms(item.durationMs)}</td>
      <td><button aria-expanded={expanded} aria-label={t('details') + ' ' + time}>
        <Icon name={expanded ? 'down' : 'next'} />
      </button></td>
    </tr>
    {expanded && <tr><td className="ragm-detail-cell" colSpan={7}><Details item={item} t={t} /></td></tr>}
  </>
}

function Pager({ t, report, change }: { t: Translate, report: Report, change(p: Partial<Query>): void }) {
  const { total, page, pageSize } = report
  const last = Math.max(1, Math.ceil(total / pageSize))
  const length = Math.min(last, 5)
  const start = Math.max(1, Math.min(page - 2, last - length + 1))
  return <footer>
    <span>{t('records', { count: total })}</span>
    <nav aria-label={t('page')}>
      <select value={pageSize} aria-label={t('size', { count: pageSize })}
        onChange={e => change({ pageSize: Number(e.target.value) })}>
        {[10, 20, 50, 100].map(count => <option value={count} key={count}>{t('size', { count })}</option>)}
      </select>
      <button disabled={page <= 1} aria-label={t('previous')} onClick={() => change({ page: page - 1 })}><Icon name="back" /></button>
      {Array.from({ length }, (_, i) => start + i).map(n =>
        <button key={n} aria-current={n === page ? 'page' : undefined} onClick={() => change({ page: n })}>{n}</button>)}
      <button disabled={page >= last} aria-label={t('next')} onClick={() => change({ page: page + 1 })}><Icon name="next" /></button>
    </nav>
  </footer>
}

function Records({ t, library, back }: Origin & { t: Translate }) {
  const [query, setQuery] = useState<Query>({ kind: 'search', window: '24h', status: 'all', page: 1, pageSize: 20 })
  const [data, setData] = useState<Report>()
  const [error, setError] = useState<Key>()
  const [expanded, setExpanded] = useState<string>()
  const table = useRef<HTMLDivElement>(null)

  function change(next: Partial<Query>) {
    setExpanded(undefined)
    setError(undefined)
    setData(undefined)
    setQuery(prev => ({ ...prev, page: 1, ...next }))
  }
  useEffect(() => {
    const controller = new AbortController()
    fetchReport(query, library?.id, controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result)
    }).catch(e => {
      if (!controller.signal.aborted) setError(e.message === 'denied' ? 'denied' : 'error')
    })
    return () => controller.abort()
  }, [query, library?.id])
  useEffect(() => { if (table.current) table.current.scrollTop = 0 }, [data])

  const loading = !data && !error
  return <section className="ragm">
    <header>
      <h1 title={library?.name}>{t('title')}{library && <span> · {library.name}</span>}</h1>
      <div className="ragm-actions">
        <button type="button" className="ragm-action" onClick={back}><Icon name="back" />{t('back')}</button>
        <button type="button" className="ragm-action" disabled={loading} onClick={() => change({ page: data?.page ?? 1 })}>
          <Icon name="refresh" />{t('refresh')}
        </button>
      </div>
    </header>
    <div className="ragm-toolbar">
      <div role="group" aria-label={t('type')} className="ragm-tabs">
        {kinds.map(kind => <button key={kind} aria-pressed={query.kind === kind}
          onClick={() => query.kind !== kind && change({ kind, status: 'all' })}>{t(kind)}</button>)}
      </div>
      <div className="ragm-actions">
        <select aria-label={t('status')} value={query.status} onChange={e => change({ status: e.target.value as Query['status'] })}>
          <option value="all">{t('all')}</option>
          {statuses.filter(key => key !== 'degraded' || query.kind === 'search').map(key =>
            <option key={key} value={key}>{t(key)}{data && ' (' + data.summary[key] + ')'}</option>)}
        </select>
        <select aria-label={t('period')} value={query.window} onChange={e => change({ window: e.target.value as Query['window'] })}>
          {periods.map(key => <option value={key} key={key}>{t(key)}</option>)}
        </select>
      </div>
    </div>
    {error ? <p className="ragm-message" role="alert">{t(error)}</p> :
      <Fragment>
        {data ? <Summary t={t} data={data.summary} /> : <div className="ragm-placeholder" aria-hidden="true" />}
        <div ref={table} className="ragm-scroll" aria-busy={loading}>
          <table aria-label={t(query.kind)}>
            <thead><tr>{(['time', ...columns[query.kind], 'status', 'duration', 'details'] as Key[]).map(key =>
              <th scope="col" key={key}>{t(key)}</th>)}</tr></thead>
            <tbody>
              {loading && Array.from({ length: 6 }, (_, n) => <tr aria-hidden="true" key={n}>
                {Array.from({ length: 7 }, (_, i) => <td key={i}><div className="ragm-placeholder" /></td>)}
              </tr>)}
              {data?.events.map(item => <Row key={item.requestId} item={item} t={t} expanded={expanded === item.requestId}
                toggle={() => setExpanded(prev => prev === item.requestId ? undefined : item.requestId)} />)}
            </tbody>
          </table>
          {data && !data.events.length && <p className="ragm-message" role="status">{t(data.summary.total ? 'none' : 'empty')}</p>}
        </div>
        {data && <Pager t={t} report={data} change={change} />}
      </Fragment>}
  </section>
}

export function Monitor({ t, admin, library, back }: Origin & Access) {
  if (!admin && !library?.owned) return null
  return <Records key={library?.id} t={t} library={library} back={back} />
}
