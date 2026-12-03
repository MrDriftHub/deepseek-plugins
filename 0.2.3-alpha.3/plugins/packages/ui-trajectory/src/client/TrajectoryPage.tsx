/** Root-scoped trajectory page with an explicitly retained Session subtree. */
import type { ConvViewOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { RecentTrajectorySnapshot } from './recent-session.ts'
import type { PAGE_NS } from './page-locales.ts'
import { TrajectoryLoadFailure, TrajectorySkeleton } from './TrajectoryLoadState.tsx'
import css from './TrajectoryPage.module.css'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** Full trajectory ledger bound independently from the main Conversation. */
    'workspace.trajectory.view': { kind: 'single'; scope: 'session'; owner: ConvViewOwnerProps }
  }
}

/** Navigation and bare source projected into framework-generated hooks. */
export interface TrajectoryPageInjected {
  readonly hooks: { readonly target: ObservableSnapshot<RecentTrajectorySnapshot> }
  readonly openConversation: (id?: SessionId) => void
}

/** Props composed by the main-slot registration and its Session child declaration. */
export type TrajectoryPageProps = PropsRuntime<'main'>
  & PropsRenderSlots<'workspace.trajectory.view'>
  & InjectFace<TrajectoryPageInjected>
  & PropsLocale<typeof PAGE_NS>

const EMPTY_VIEW_OWNER: ConvViewOwnerProps = {
  inspectCall: undefined,
  inspectRequest: undefined,
  viewRequest: null,
  openView: () => {},
  completeViewRequest: () => {},
}

function TrajectoryPageContent({ target, SessionProvider, renderSlot, t }:
  Pick<TrajectoryPageProps, 'SessionProvider' | 'renderSlot' | 't'> & { readonly target: RecentTrajectorySnapshot }) {
  switch (target.phase) {
    case 'ready':
      return target.reference === undefined ? <TrajectoryLoadFailure label={t('loadFailed')} /> : (
        <SessionProvider session={target.reference}>
          {renderSlot('workspace.trajectory.view', EMPTY_VIEW_OWNER)}
        </SessionProvider>
      )
    case 'loading':
      return <TrajectorySkeleton label={t('loading')} />
    case 'unavailable':
      return <TrajectoryLoadFailure label={t('loadFailed')} />
    case 'none':
    case 'blank':
      return (
        <div className={css.empty}>
          <p className={css.message}>{t(target.phase)}</p>
          <p className={css.detail}>{t(`${target.phase}Detail`)}</p>
        </div>
      )
  }
}

/**
 * Render the original complete ledger or a localized navigation/lifecycle state.
 * @param props - Framework props, explicit Session source, and navigation actions.
 * @returns Standalone trajectory page without a Conversation composer.
 */
export function TrajectoryPage({
  useTarget, SessionProvider, renderSlot, openConversation, t,
}: TrajectoryPageProps) {
  const target = useTarget(value => value)
  return (
    <section className={css.page} aria-label={t('title')} data-trajectory-page="">
      <header className={css.header} data-window-drag>
        <div className={css.heading}>
          <h1 className={css.title}>{t('title')}</h1>
          {target.title !== undefined && (
            <p className={css.sessionTitle} title={target.title} aria-label={t('recent')}>{target.title}</p>
          )}
        </div>
        <button className={css.button} type="button" onClick={() => { openConversation(target.sessionId) }}>
          {t('back')}
        </button>
      </header>
      <div className={css.body}>
        <TrajectoryPageContent target={target} SessionProvider={SessionProvider} renderSlot={renderSlot} t={t} />
      </div>
    </section>
  )
}
