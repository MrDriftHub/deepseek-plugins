import { useState } from 'react'
import { Icon } from '../../shared/Controls'
import type { Key, Translate } from '../../shared/locales'
import { monitorKey, readSourceKey, type MonitorKey } from '../../shared/monitor-locales'
import { date } from '../../shared/RunInfo'
import type { Activity, Kind } from './events'

export const duration = (n: number) => n > 0 && n < 0.01 ? '<0.01' : Number(n.toFixed(2))
const countKeys = ['text', 'vector', 'fusion', 'rerank'] as const
const columns: Record<Kind, Key[]> = {
  search: ['monitorSource', 'monitorToolName', 'method', 'monitorReturned'],
  index: ['monitorStrategy', 'monitorChunks', 'monitorVectors'],
  read: ['monitorSource', 'monitorToolName', 'monitorCharacters', 'monitorHasMore'],
}

function Details({ item, t, source }: { item: Activity, t: Translate, source: string }) {
  const stage = item.kind === 'index' && item.stage === 'vector' ? 'writeVector'
    : item.kind === 'index' && item.stage === 'read' ? 'original' : item.stage
  const timings = Object.entries(item.timingsMs ?? {}).filter(([, n]) => n > 0)
  const peak = Math.max(1, ...timings.map(([, n]) => n))
  return <div className="re-monitor-details">
    <dl>
      <div><dt>{t('monitorRequest')}</dt><dd>{item.requestId}</dd></div>
      {item.kind !== 'search' && <div><dt>{t('monitorSource')}</dt><dd>{source}</dd></div>}
      {item.scope && <div><dt>{t('scope')}</dt><dd>{t(monitorKey(item.scope))}</dd></div>}
      <div><dt>{t(item.status === 'failed' ? 'monitorFailedAt' : 'monitorStage')}</dt><dd>{t(monitorKey(stage))}</dd></div>
      {!!item.degraded?.length && <div><dt>{t('monitorFallback')}</dt><dd>{item.degraded.map(x => t(monitorKey(x))).join(' / ')}</dd></div>}
      {item.dimension != null && <div><dt>{t('monitorDimension')}</dt><dd>{item.dimension}</dd></div>}
      {item.reusedChunks != null && <div><dt>{t('monitorReused')}</dt><dd>{t(item.reusedChunks ? 'monitorReusedYes' : 'monitorReusedNo')}</dd></div>}
      {item.counts && <div><dt>{t('monitorCandidates')}</dt><dd>
        {countKeys.map(key => t(monitorKey(key)) + ' ' + item.counts![key]).join(' · ')}
      </dd></div>}
    </dl>
    {!!timings.length && <div className="re-monitor-timings">
      <strong>{t('monitorTimings')}</strong>
      {timings.map(([key, n]) => <div key={key}>
        <span>{t(monitorKey(key as MonitorKey))}</span><span className="re-monitor-bar"><i style={{ width: n / peak * 100 + '%' }} /></span>
        <span>{duration(n)} ms</span>
      </div>)}
    </div>}
  </div>
}

interface RowProps {
  item: Activity
  t: Translate
  expanded: boolean
  toggle(): void
}

function Row({ item, t, expanded, toggle }: RowProps) {
  const time = date(Date.parse(item.timestamp))
  const source = t(item.kind === 'read' ? readSourceKey(item.source) : monitorKey(item.source))
  const cells = item.kind === 'search' ? [source, item.tool, item.mode && t(monitorKey(item.mode)), item.counts?.returned]
    : item.kind === 'index' ? [item.strategy && t(monitorKey(item.strategy)), item.chunks, item.vectors]
    : [source, item.tool, item.characters, item.hasMore == null ? undefined : t(item.hasMore ? 'monitorYes' : 'monitorNo')]
  const id = 're-record-' + item.requestId
  return <>
    <tr className="re-monitor-event" data-expanded={expanded || undefined} onClick={toggle}>
      <td><time dateTime={item.timestamp}>{time}</time></td>
      {cells.map((value, i) => <td data-label={t(columns[item.kind][i])} key={i}>{value ?? '—'}</td>)}
      <td data-label={t('monitorStatus')}><span data-status={item.status}>{t(monitorKey(item.status))}</span></td>
      <td data-label={t('latency')}>{duration(item.durationMs)} ms</td>
      <td><button type="button" className="re-icon" aria-expanded={expanded} aria-controls={expanded ? id : undefined}
        aria-label={t('monitorDetails') + ' · ' + time + ' · ' + item.requestId}>
        <Icon name="next" />
      </button></td>
    </tr>
    {expanded && <tr id={id} className="re-monitor-extra"><td colSpan={columns[item.kind].length + 4}><Details item={item} t={t} source={source} /></td></tr>}
  </>
}

export function ActivityTable({ t, label, kind, items }: { t: Translate; label: string; kind: Kind; items: Activity[] }) {
  const [expanded, setExpanded] = useState<string>()
  const headers: Key[] = ['monitorTime', ...columns[kind], 'monitorStatus', 'latency', 'monitorDetails']
  return <table className="re-monitor-table" aria-label={label} data-kind={kind}>
    <thead><tr>{headers.map(key => {
      const hint = key === 'monitorHasMore' ? t('monitorHasMoreHint')
        : key === 'monitorCharacters' ? t('monitorCharactersHint') : undefined
      return <th key={key} scope="col" data-re-tip={hint} tabIndex={hint ? 0 : undefined} aria-description={hint}>{t(key)}</th>
    })}</tr></thead>
    <tbody>{items.map(item => <Row key={item.requestId} item={item} t={t} expanded={expanded === item.requestId}
      toggle={() => setExpanded(previous => previous === item.requestId ? undefined : item.requestId)} />)}
    </tbody>
  </table>
}
