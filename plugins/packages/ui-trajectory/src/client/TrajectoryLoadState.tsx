import css from './TrajectoryLoadState.module.css'

export function TrajectorySkeleton({ label, ledgerOnly = false }: {
  readonly label: string
  readonly ledgerOnly?: boolean
}) {
  return (
    <div className={css.skeleton} data-trajectory-loading="">
      <span className={css.visuallyHidden} role="status">{label}</span>
      <div aria-hidden="true">
        {!ledgerOnly && (
          <>
            <div className={css.toolbar}>
              <span /><span /><span /><span />
            </div>
            <div className={css.timeline}>
              <div className={css.timelineLabels}><span /><span /><span /></div>
              <div className={css.timelineLanes}><span /><span /><span /></div>
            </div>
          </>
        )}
        <div className={css.row}><span /><span /></div>
        <div className={css.row}><span /><span /></div>
        <div className={css.row}><span /><span /></div>
        <div className={css.row}><span /><span /></div>
        <div className={css.row}><span /><span /></div>
        <div className={css.row}><span /><span /></div>
      </div>
    </div>
  )
}

export function TrajectoryLoadFailure({ label }: { readonly label: string }) {
  return <p className={css.failure} role="alert">{label}</p>
}
