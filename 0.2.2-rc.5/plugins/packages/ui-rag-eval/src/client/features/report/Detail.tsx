import { useMemo, useState } from 'react'
import type { Detail } from '../../shared/api'
import { Cell, Icon } from '../../shared/Controls'
import type { Translate } from '../../shared/locales'
import { useModal } from '../../shared/useDialog'
import { heading, locate, preview } from './passages'

type Props = { t: Translate; data: Detail }
type Source = { name: string; library: string | null; text: string }

function Original({ t, title, source, match, close }: {
  t: Translate; title: string; source: Source; match?: ReturnType<typeof locate>; close(): void
}) {
  const { id, form, trap } = useModal(close)
  const { name, text, library } = source
  return <div className="re-shade" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
    <form className="re-dialog re-original" role="dialog" aria-modal="true" aria-labelledby={id}
      ref={form} onKeyDown={trap} onSubmit={e => e.preventDefault()}>
      <header><h2 id={id}>{title}</h2>
        <button type="button" data-cancel="" aria-label={t('close')} className="re-icon" onClick={close}>
          <Icon name="close" />
        </button>
      </header>
      <div><strong><Icon name="file" />{name}</strong><small>{library}</small></div>
      <p>{match ? <>{text.slice(0, match.from)}<mark>{text.slice(match.from, match.to)}</mark>{text.slice(match.to)}</> : text}</p>
    </form>
  </div>
}

function Passage({ t, title, source, query, expected, rank, message }: {
  t: Translate; title: string; source?: Source | null; query: string; expected?: string; rank?: string; message?: string
}) {
  const [open, show] = useState(false)
  const text = source?.text ?? ''
  const match = useMemo(() => expected ? locate(text, expected) : undefined, [text, expected])
  const excerpt = useMemo(() => preview(match ? text.slice(match.from, match.to) : text, query), [match, text, query])
  return <section className="re-passage" aria-label={title}>
    <header>
      <h3>{title}</h3>{rank && <small>{rank}</small>}
      {source && text && <button type="button" className="re-view" aria-haspopup="dialog"
        aria-label={t('readOriginal') + ' · ' + title} onClick={() => show(true)}>
        {t('readOriginal')}<Icon name="open" size={14} />
      </button>}
    </header>
    {source ? <>
      <Cell text={source.name} icon strong />
      <small className="re-source-meta">{[source.library, heading(text)].filter(Boolean).join(' · ')}</small>
      <p>{match ? <mark>{excerpt}</mark> : excerpt}</p>
    </> : <p className="re-note">{message}</p>}
    {open && source && <Original t={t} title={[title, rank].filter(Boolean).join(' · ')}
      source={source} match={match} close={() => show(false)} />}
  </section>
}

function Comparison({ t, data }: Props) {
  const { row, hits, task } = data
  const [selected, select] = useState(row.rank ? row.rank - 1 : 0)
  const hit = hits[selected]
  const matched = !row.error && row.rank > 0
  const sections = useMemo(() => hits.map(item => item && heading(item.text)), [hits])
  const reference = { name: row.document || t('missing'), library: row.library, text: row.expected }
  const empty = row.error ? t(row.error === 'unavailable' ? 'missing' : row.error)
    : hits.length ? t('stale') : t('emptyResults')
  return <article className="re-detail">
    <div className="re-question">
      <h2>{row.restricted || !row.query ? t('restricted') : row.query}</h2>
      {!row.restricted && (matched
        ? <span className="re-hit"><Icon name="yes" />{t('hitAt', { count: row.rank })}</span>
        : <span className="re-danger"><Icon name="no" />{t(row.error ? 'error' : 'miss')}</span>)}
    </div>
    {!row.restricted && <>
      <div className="re-passage-pair">
        <Passage t={t} title={t('expected')} source={reference} query={row.query} />
        <Passage t={t} title={t('actual')} source={hit} query={row.query} message={empty}
          expected={row.rank === selected + 1 ? row.expected : undefined}
          rank={hits.length ? t('rank', { count: selected + 1 }) : undefined} />
      </div>
      {row.outside && !row.error && <p className="re-note">{t('outReason')}</p>}
      <div className="re-results-heading">
        <h3>{t('results')}</h3>
        <small>{[t(task.mode), task.rerank && !row.degraded.includes('rerank') && t('rerank'),
          'Top ' + task.limit].filter(Boolean).join(' · ')}</small>
        {!row.error && <small><Icon name="watch" />{row.ms} ms</small>}
      </div>
      {!!row.degraded.length && <p className="re-note">{t('stageHint')} · {row.degraded.map(stage =>
        t(stage === 'rerank' ? 'rerank' : 'vector')).join(' / ')}</p>}
      {hits.length > 0 && <ol className="re-ranked" data-sections={sections.some(Boolean) || undefined}>
        {hits.map((item, i) => {
          const rank = t('rank', { count: i + 1 })
          const name = item?.name ?? t('stale')
          const label = [rank, name, sections[i], item?.library, row.rank === i + 1 && t('hit')].filter(Boolean).join(' · ')
          return <li key={i}>
            <button type="button" aria-pressed={selected === i} onClick={() => select(i)}
              aria-label={label} data-re-tip={label}>
              <Icon name={selected === i ? 'yes' : 'file'} size={15} />
              <span>{rank}</span><span>{name}</span>
              <small className="re-section">{sections[i]}</small>
              <small className="re-source-library">{item?.library}</small>
              <span className="re-hit">{row.rank === i + 1 && <><Icon name="yes" size={14} />{t('hit')}</>}</span>
              <Icon name="next" size={14} />
            </button>
          </li>
        })}
      </ol>}
    </>}
  </article>
}

export function Single(props: Props) {
  return <Comparison key={props.data.task.id + '/' + props.data.index} {...props} />
}
