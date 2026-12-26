import { useState, type ReactNode } from 'react'
import { MARKET_PATH } from '../../contracts/market.ts'

/** Preserve the card layout while the active catalog loads. */
export function SkillCardSkeletons({ label, pendingLabel, personal = false }: {
  label: string; pendingLabel: string; personal?: boolean
}) {
  return <div role="status" aria-label={label}>
    <ul className="dsh-market-column dsh-market-list" aria-hidden="true">
      {[0, 1, 2].map(index => <li key={index} className="dsh-market-card dsh-market-card-skeleton">
        <span className="dsh-market-card-icon dsh-market-placeholder" />
        <span className="dsh-market-placeholder dsh-market-skeleton-title" />
        <span className={personal ? 'dsh-market-switch dsh-market-placeholder' : 'dsh-market-placeholder dsh-market-card-install'}
          data-pending-label={personal ? undefined : pendingLabel} />
        <span className="dsh-market-skeleton-description">
          <span className="dsh-market-placeholder" />
          <span className="dsh-market-placeholder" />
        </span>
        <span className="dsh-market-card-metrics">
          <span className="dsh-market-placeholder dsh-market-skeleton-metric" />
          {personal && <span className="dsh-market-placeholder dsh-market-skeleton-metric" />}
        </span>
      </li>)}
    </ul>
  </div>
}

/** Shared layout and preview trigger for a published or installed skill. */
export function SkillCard({ name, description, iconId, action, metrics, onPreview }: {
  name: string; description: string; iconId?: string; action: ReactNode
  metrics: ReactNode; onPreview(trigger: HTMLButtonElement): void
}) {
  const [failedIcon, setFailedIcon] = useState<string>()
  const visibleIcon = iconId && failedIcon !== iconId ? iconId : undefined
  const letters = Array.from(name.trim())
  const initial = letters[0]?.toUpperCase() ?? '—'
  const color = letters.reduce((sum, letter) => sum + (letter.codePointAt(0) ?? 0) + 1, 0) % 4
  return <li className="dsh-market-card">
    <span className="dsh-market-card-icon" data-color={visibleIcon ? undefined : color} aria-hidden="true">
      {visibleIcon ? <img alt="" loading="lazy" src={MARKET_PATH + '/icon/' + encodeURIComponent(visibleIcon)}
        onError={() => setFailedIcon(visibleIcon)} /> : initial}
    </span>
    <h2>
      <button type="button" className="dsh-market-card-title" title={name} aria-haspopup="dialog"
        onClick={event => onPreview(event.currentTarget)}>{name}</button>
      <span className="dsh-market-title-focus" aria-hidden="true">{name}</span>
    </h2>
    {action}
    <p className="dsh-market-card-description" title={description}>{description}</p>
    <div className="dsh-market-card-metrics">{metrics}</div>
  </li>
}
