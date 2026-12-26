import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Cell, Icon, Metric, useHoverDelay } from '../../shared/Controls'
import type { Dashboard, Metrics, Mode } from '../../shared/api'
import type { Translate } from '../../shared/locales'
import { trendLayout } from './trend'

export type Layout = 'wide' | 'overview' | 'issues'
type Props = { t: Translate; data: Dashboard }
const modes: Mode[] = ['hybrid', 'vector', 'text']
const modeColors = ['#386cf4', '#8058d6', '#bd6b13']
const num = (value: number) => value.toLocaleString('en-US')
const pct = (n: number, total: number) => total ? (100 * n / total).toFixed(2) + '%' : '—'
const rate = (b: Metrics) => pct(b.hits, b.evaluated)
const first = (b: Metrics) => pct(b.ranks[0] || 0, b.evaluated)
const average = (b: Metrics) => b.evaluated ? Math.round(b.duration / b.evaluated) : null
const short = (day: string) => day.slice(5).replace('-', '/')

function useBox() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, set] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current!
    const measure = () => {
      const width = el.clientWidth, height = el.clientHeight
      set(last => last.width === width && last.height === height ? last : { width, height })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [])
  return { ref, ...size }
}

function usePages(total: number, capacity: number, label: string, t: Translate, newest = false) {
  const [index, set] = useState(0)
  const size = Math.max(1, Math.floor(capacity))
  const pages = Math.max(1, Math.ceil(total / size))
  const page = Math.min(index, pages - 1)
  const position = newest ? pages - page - 1 : page
  const end = newest ? total - page * size : Math.min(total, (page+1)*size)
  const start = newest ? Math.max(0, end-size) : page*size
  const pager = pages > 1 && <nav className="re-turn" aria-label={label}>
    <button aria-label={t('previous')} disabled={!position} onClick={() => set(page + (newest ? 1 : -1))}>
      <Icon name="previous" size={14} />
    </button>
    <span aria-live="polite">{position+1} / {pages}</span>
    <button aria-label={t('next')} disabled={position+1 === pages} onClick={() => set(page + (newest ? -1 : 1))}>
      <Icon name="next" size={14} />
    </button>
  </nav>
  return { start, end, pager }
}

function Panel({ title, extra, children, className = '' }: {
  title: ReactNode; extra?: ReactNode; children: ReactNode; className?: string
}) {
  return <section className={'re-card ' + className}>
    <div className="re-card-title"><h3>{title}</h3>{extra}</div>{children}
  </section>
}

function MetricsBar({ data, t }: Props) {
  const b = data.totals
  return <dl className="re-kpis">
    <Metric icon="layers" label={t('tasks')} value={num(data.tasks)} />
    <Metric icon="list" label={t('evaluated')} value={num(b.evaluated)} />
    <Metric icon="book" label={t('documentHits')} value={num(b.documentHits)} />
    <Metric icon="yes" label={t('passageHits')} value={num(b.hits)} />
    <Metric icon="medal" label={t('first')} value={first(b)} />
    <Metric icon="watch" label={t('average')} value={average(b)} />
  </dl>
}

function Gauge({ t, data }: Props) {
  const id = useId().replace(/:/g, '')
  const b = data.totals
  const value = b.evaluated ? b.hits / b.evaluated : 0
  const point = (fraction: number, radius: number) => {
    const angle = (150 + 240 * fraction) * Math.PI / 180
    return [150 + Math.cos(angle) * radius, 147 + Math.sin(angle) * radius]
  }
  const arc = (r: number) => 'M' + point(0, r).join(' ') + ' A' + r + ' ' + r + ' 0 1 1 ' + point(1, r).join(' ')
  const [cx, cy] = point(value, 112)
  return <section className="re-card re-gauge" aria-label={t('overall')}>
    <svg viewBox="0 0 300 232" role="img" aria-label={t('overall') + ' ' + rate(b)}>
      <defs><linearGradient id={id}><stop stopColor="var(--accent)" /><stop offset="1" stopColor="#69aeff" /></linearGradient></defs>
      {Array.from({ length: 61 }, (_, i) => {
        const [x1,y1] = point(i/60, 126), [x2,y2] = point(i/60, i%6 ? 131 : 137)
        return <line key={i} {...{ x1,y1,x2,y2 }} stroke="var(--accent)" opacity={i <= value*60 ? .65 : .22} />
      })}
      <g fill="none" stroke="var(--rule)" strokeLinecap="round">
        <path d={arc(99)} />
        <path d={arc(112)} strokeWidth="13" />
        {!!value && <path d={arc(112)} pathLength="1" stroke={'url(#' + id + ')'}
          strokeWidth="13" strokeDasharray={value + ' 1'} />}
      </g>
      {!!b.evaluated && <circle cx={cx} cy={cy} r="6" fill="var(--accent)" stroke="var(--paper)" strokeWidth="3" />}
      <g textAnchor="middle" fill="var(--muted)" fontSize="14">
        <text x="150" y="116" fontSize="17">{t('overall')}</text>
        <text x="150" y="167" fill="var(--ink)" fontSize="40" fontWeight="650" letterSpacing="-1">{rate(b)}</text>
        <text x="150" y="196" fontSize="17">{num(b.hits)} / {num(b.evaluated)}</text>
        <text x="18" y="225">0%</text><text x="278" y="225">100%</text>
      </g>
    </svg>
    <dl>{modes.map((mode,i) => <div key={mode}><dt>{t(mode)}</dt>
      <dd style={{ color: modeColors[i] }}>{rate(data.modes[mode])}</dd></div>)}</dl>
  </section>
}

function Libraries({ data, t }: Props) {
  const list = data.libraries.filter(lib => lib.totals.evaluated).sort((a,b) =>
    (b.totals.hits / b.totals.evaluated || 0) - (a.totals.hits / a.totals.evaluated || 0))
  const { ref, height } = useBox()
  const { start, end, pager } = usePages(list.length, (height+3)/36, t('byLib'), t)
  return <Panel title={t('byLib')} extra={pager}>
    <div className="re-library-bars" ref={ref}>
      {!list.length && <p className="re-empty">{t('noSamples')}</p>}
      {list.slice(start,end).map(({ id, name, totals: b }) =>
      <div key={id} data-re-tip={name + ' · ' + num(b.hits) + ' / ' + num(b.evaluated)}>
        <span>{name}</span><b>{rate(b)}</b>
        <div className="re-track"><i style={{ width: b.evaluated ? rate(b) : 0 }} /></div>
      </div>)}</div>
  </Panel>
}

function Stages({ data, t }: Props) {
  const b = data.totals
  const stages = [
    [t('inScope'), b.inScope], [t('returned'), b.returned],
    [t('documentHits'), b.documentHits], [t('passageHits'), b.hits],
  ] as const
  return <Panel title={t('stages')} extra={<small>{t('evaluated')} {num(b.evaluated)}</small>}>
    <div className="re-library-bars re-stages">
      {stages.map(([label, count]) => <div key={label}>
        <span>{label}</span><b>{num(count)}</b>
        <div className="re-track"><i style={{ width: b.evaluated ? pct(count,b.evaluated) : 0 }} /></div>
      </div>)}
    </div>
  </Panel>
}

function Distribution({ data, t, ranks }: Props & { ranks?: boolean }) {
  const b = data.totals
  const sum = b.hits
  const k = b.ranks.length
  const segment = (lo: number, hi: number, color: string) => ({
    name: t('rank', { count: lo === hi ? lo : lo + '–' + hi }),
    value: b.ranks.slice(lo-1, hi).reduce((a,c) => a+c,0), color,
  })
  const sections = ranks ? [
    segment(1,1,'var(--accent)'), ...(k>1 ? [segment(2, Math.min(3,k),'var(--violet)')] : []),
    ...(k>3 ? [segment(4,k,'#6eb9ef')] : []),
  ] : modes.map((mode, i) => ({ name: t(mode), value: data.modes[mode].hits, color: modeColors[i] }))
  let start = 0
  const arcs = sections.map(s => {
    const size = sum ? 100*s.value/sum : 0
    const arc = { ...s, size, start }
    start += size
    return arc
  })
  return <Panel title={t(ranks ? 'rankChart' : 'byMode')}>
    <div className={'re-dist' + (ranks ? ' re-ranks' : '')}>
      <div className="re-wheel">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <g fill="none" strokeWidth="13" transform="rotate(-90 60 60)">
            <circle cx="60" cy="60" r="52" stroke="var(--soft)" />
            {arcs.map(a => !!a.size && <circle key={a.name} cx="60" cy="60" r="52" pathLength="100"
              stroke={a.color} strokeDasharray={(a.size === 100 ? 100 : Math.max(a.size * .9, a.size - .45)) + ' 100'}
              strokeDashoffset={-a.start} data-re-tip={a.name + ' · ' + num(a.value)} />)}
          </g>
        </svg>
        <div><b>{num(sum)}</b><span>{t('passageHits')}</span></div>
      </div>
      <dl>{sections.map(s => <div key={s.name}>
        <dt><i style={{ background: s.color }} />{s.name}</dt><dd>{num(s.value)}</dd>
        <dd>{pct(s.value, sum)}</dd></div>)}</dl>
    </div>
  </Panel>
}

function Legend({ t, trend }: { t: Translate; trend: boolean }) {
  return <div className="re-legend">{modes.map((mode,i) =>
    <span key={mode}>{trend
      ? <svg width="20" height="10" aria-hidden="true" stroke={modeColors[i]} strokeWidth="2">
          <path d="M1 5h18" strokeLinecap="round" /><circle cx="10" cy="5" r="3" fill="var(--paper)" />
        </svg>
      : <i style={{ background: modeColors[i] }} />}{t(mode)}</span>)}</div>
}

function TrendLines({ series, min, width, height }: {
  series: (number | null)[][]; min: number; width: number; height: number
}) {
  const id = useId().replace(/:/g, '')
  if (!width || !height) return null
  const { lines, points, labels } = trendLayout(series, min, width, height)
  const fill = lines.findIndex(line => line.area)
  return <svg className="re-trend" aria-hidden="true">
    {fill >= 0 && <>
      <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2={height}>
        <stop stopColor={modeColors[fill]} stopOpacity=".17" />
        <stop offset="1" stopColor={modeColors[fill]} stopOpacity="0" />
      </linearGradient></defs>
      <path fill={'url(#' + id + ')'} d={lines[fill].area} />
    </>}
    {lines.map(({ stroke }, n) => stroke &&
      <path key={n} d={stroke} stroke={modeColors[n]} strokeWidth="2.3" fill="none" />)}
    {points.map(({ x, y, modes, latest }, i) =>
      <g key={i} transform={'translate(' + x + ' ' + y + ')'}>
        {latest && <circle r={8 + (modes.length - 1) * 2} fill={modeColors[modes[0]]} opacity=".15" />}
        {modes.map((m, ring) => <circle key={m} r={3.4 + ring * 2} strokeWidth="2"
          fill={ring ? 'none' : latest ? modeColors[m] : 'var(--paper)'}
          stroke={latest && !ring ? 'var(--paper)' : modeColors[m]} />)}
      </g>)}
    {labels.map(({ x, y, value, modes, latest }, i) =>
      <text key={i} x={x} y={y} textAnchor="middle" dy=".35em" fill="currentColor"
        style={{ color: latest && modes.length === 1 ? modeColors[modes[0]] : 'var(--muted)' }}>
        {value.toFixed(2)}%
      </text>)}
  </svg>
}

function Plot({ data, t, kind }: Props & { kind: 'trend' | 'latency' | 'hits' }) {
  const [index, setIndex] = useState<number>()
  const defer = useHoverDelay()
  const hover = (n?: number) => { defer(); setIndex(n) }
  const { ref, width, height } = useBox()
  const days = data.days
  const latency = kind === 'latency', trend = kind === 'trend'
  const caption = t(latency ? 'dailyTime' : trend ? 'trend' : 'perMode')
  const metric = (b: Metrics) => latency ? average(b) : !trend ? b.hits : b.evaluated ? 100*b.hits/b.evaluated : null
  const values = days.map(d => metric(d.totals))
  const series = latency ? [values] : modes.map(mode => days.map(d => metric(d.modes[mode])))
  const min = data.totals.evaluated && trend && series.every(row => row.every(v => v == null || v >= 80)) ? 80 : 0
  const max = trend ? 100 : Math.max(1, Math.ceil(Math.max(...values.map(v=>v??0))/4))*4
  const step = 1000 / days.length
  const selected = index === undefined ? undefined : days[index]
  const detail = (b: Metrics) => kind === 'hits' ? num(b.hits) : latency && b.evaluated ? average(b) + ' ms' : rate(b)
  return <Panel title={caption} extra={latency ? <small>{t('unitMs')}</small> : <Legend t={t} trend={trend} />}>
    <div className={trend ? 're-plot re-trend-plot' : 're-plot'} ref={ref} onMouseLeave={() => hover()}>
      {[0,1,2,3,4].map(i => <div className="re-gridline" key={i} style={{ top: i*25+'%' }}>
        <span>{max-(max-min)*i/4}{trend && '%'}</span></div>)}
      {trend ? <TrendLines {...{ series, min, width, height }} /> :
        <svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
          {series.map((row, n) => <g key={n} fill={latency ? 'var(--accent)' : modeColors[n]}>{row.map((v,i) => {
            const base = series.slice(0,n).reduce((sum,s) => sum + (s[i] ?? 0),0)
            return v != null && <rect key={i} x={step*(i+.23)} width={step*.54} y={200*(1-(base+v)/max)}
              height={200*v/max} rx="3" opacity={latency ? .85 : 1} />
          })}</g>)}
        </svg>}
      {days.map((d,i) => <div className="re-day" key={d.date} onMouseEnter={() => { hover(); defer(() => setIndex(i)) }}
        onClick={() => hover(i)} onKeyDown={e => { if (e.key === 'Escape') hover() }} onFocus={() => hover(i)} onBlur={() => hover()}
        tabIndex={0} role="img" aria-label={d.date + ' ' + (latency ? detail(d.totals) : modes.map(m => t(m)+' '+detail(d.modes[m])).join(', '))}
        style={{ width: 100/days.length+'%', left: i*100/days.length+'%' }}>
        {(i === days.length-1 || (i % Math.ceil(days.length/7) === 0 && days.length-1-i >= Math.ceil(days.length/10))) &&
          <span className={Math.round(i/Math.ceil(days.length/7)) % 2 ? 're-minor' : undefined}>{short(d.date)}</span>}
      </div>)}
      {selected && <div className="re-chart-tip" style={{ left: 'clamp(min(50%, 90px), '+(index!+.5)*100/days.length+'%, max(50%, 100% - 90px))' }}>
        <b>{selected.date}</b>
        {latency ? <div>{caption} <b>{detail(selected.totals)}</b></div> : modes.map((m,i) =>
          <div key={m}><span><i style={{ background: modeColors[i] }} />{t(m)}</span><b>{detail(selected.modes[m])}</b></div>)}
      </div>}
    </div>
  </Panel>
}

function Heatmap({ data, t }: Props) {
  const max = data.libraries.reduce((n,lib) => Math.max(n, ...Object.values(lib.days).map(b => b.hits)), 1)
  const legend = <div className="re-scale">{t('less')}{[.08,.18,.38,.58,.78,1].map(n =>
    <i key={n} style={{ opacity: n }} />)}{t('higher')}</div>
  const { ref, width, height } = useBox()
  const libs = usePages(data.libraries.length, (height-30)/33, t('library'), t)
  const dates = usePages(data.days.length, (width-158)/38, t('period'), t, true)
  const days = data.days.slice(dates.start, dates.end)
  return <Panel title={t('heat')} extra={libs.pager || legend}>
    <div className="re-map" ref={ref}>
      <table><thead><tr><th>{dates.pager || t('library')}</th>{days.map(d => <th key={d.date}>{short(d.date)}</th>)}<th>{t('all')}</th></tr></thead>
        <tbody>{data.libraries.slice(libs.start,libs.end).map(lib => <tr key={lib.id}>
          <th data-re-tip={lib.name} data-re-cut="">{lib.name}</th>
          {days.map(({ date }) => {
            const b = lib.days[date]
            const n = b?.hits ?? 0
            const tip = [lib.name, date, t('times') + ' ' + num(n), ...(b?.evaluated
              ? [t('evaluated') + ' ' + num(b.evaluated), t('rate') + ' ' + rate(b)]
              : [t(b?.errors || b?.skipped ? 'noSamples' : 'untested')])].join(' · ')
            return <td key={date} data-re-tip={tip} aria-label={tip} tabIndex={0}>
              <i style={{ opacity: n ? .18 + .82*n/max : .08 }} /><span style={{ color: n/max > .64 ? 'var(--inverse)' : undefined }}>{num(n)}</span>
            </td>
          })}
          <td><b>{num(lib.totals.hits)}</b></td></tr>)}</tbody>
      </table>
    </div>
  </Panel>
}

function Comparison({ data, t }: Props) {
  return <Panel title={t('modeChart')}>
    <div className="re-mode-comparison"><table>
      <thead><tr>{(['method','evaluated','hit','rate','average'] as const).map(k => <th key={k}>{t(k)}</th>)}</tr></thead>
      <tbody>{modes.map((mode,i) => {
        const b = data.modes[mode]
        return <tr key={mode}><th><i style={{ background: modeColors[i] }} />{t(mode)}</th>
          <td>{num(b.evaluated)}</td><td>{num(b.hits)}</td><td><b>{rate(b)}</b></td>
          <td>{b.evaluated ? average(b) + ' ms' : '—'}</td></tr>
      })}</tbody>
    </table></div>
  </Panel>
}

function Frequent({ data, t, full }: Props & { full: boolean }) {
  return <Panel title={t('repeated')} extra={<small>{t('times')}</small>}>
    <ol className="re-most">{data.frequent.map((q,i) =>
      <li key={i}><b>{i+1}</b><Cell text={full ? t('number', { count: i+1 }) : q.query} />
        <div className="re-track"><i style={{ width: q.count*100/data.frequent[0].count+'%' }} /></div>
        <span>{num(q.count)}</span></li>)}
    </ol>
    {!data.frequent.length && <div className="re-empty">{t(!data.totals.evaluated ? 'noSamples' : 'noMatch')}</div>}
  </Panel>
}

// Size against the host panel, including when the sidebar or a split pane changes.
function Charts({ t, data, layout, full }: Props & { layout: Layout; full: boolean }) {
  const { ref, width, height } = useBox()
  const props = { t, data }
  const wide = layout === 'wide'
  const charts = wide ? [
    <Libraries key="lib" {...props} />, <Gauge key="rate" {...props} />, <Distribution key="modes" {...props} />,
    <Plot key="trend" {...props} kind="trend" />, <Plot key="ms" {...props} kind="latency" />,
  ] : layout === 'overview' ? [
    <Plot key="trend" {...props} kind="trend" />, <Distribution key="rank" {...props} ranks />,
    <Libraries key="lib" {...props} />, <Comparison key="modes" {...props} />,
  ] : [
    <Heatmap key="heat" {...props} />, <Stages key="stages" {...props} />,
    <Plot key="stack" {...props} kind="hits" />, <Frequent key="questions" {...props} full={full} />,
  ]
  const desktop = width >= 770 && height >= 408
  const cols = width >= 700 ? 2 : 1
  const rows = height >= 510 ? 2 : 1
  const { start, end, pager } = usePages(charts.length, cols*rows, t('layout'), t)
  const cut = wide ? 3 : 2
  const cards = wide ? [charts[1], charts[0], ...charts.slice(2)] : charts
  return <div className="re-plots" ref={ref} data-short={height < 565 || undefined}>
    {desktop ? <>
      <div className="re-main">{charts.slice(0,cut)}</div>
      <div className="re-more">{charts.slice(cut)}</div>
    </> : <>
      <div className="re-deck" style={{ gridTemplateColumns: end-start === 1 ? '1fr' : '1fr '.repeat(cols) }}>
        {cards.slice(start,end)}
      </div>
      {pager}
    </>}
  </div>
}

export function Board({ data, t, layout, full, available, reset, open }: Props & {
  layout: Layout; full: boolean; available: boolean; reset(): void; open?(): void
}) {
  const props = { data, t }
  return <div className={'re-board re-' + layout}>
    <MetricsBar {...props} />
    {(!available || !data.tasks) && <div className="re-blank" role="status">
      <Icon name="layout" size={32} />
      <h3>{t(!available ? 'noLibraries' : data.hasHistory ? 'noPeriod' : 'noStats')}</h3>
      {available && (data.hasHistory ? <button onClick={reset}>{t('resetBoard')}</button> : <>
        <p>{t(data.count ? 'readyHint' : 'boardHint')}</p>
        {open && !full && !data.count && <button onClick={open}>{t('questions')}<Icon name="next" /></button>}
      </>)}
    </div>}
    <Charts key={layout} {...props} layout={layout} full={full} />
  </div>
}
