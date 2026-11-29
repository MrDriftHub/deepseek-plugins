/** Client-local navigation memory and the independent trajectory page's Session reference. */
import { notifySubscribers, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ISessions, SessionListState, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { MainPanelId, PanelInfo } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** Read-only trajectory inspection, independent of the main Conversation. */
    workspaceTrajectory: unknown
  }
}

/** Visible state of the independently bound trajectory page. */
export interface RecentTrajectorySnapshot {
  readonly phase: 'none' | 'loading' | 'ready' | 'blank' | 'unavailable'
  readonly sessionId?: SessionId
  readonly title?: string
  readonly reference?: SessionReference
}

/** Public Client capabilities required by the trajectory selection owner. */
export interface RecentSessionOptions {
  readonly sessions: Pick<ISessions, 'list' | 'retain'>
  readonly panelInfo: ObservableSnapshot<PanelInfo>
  readonly panelId: MainPanelId
  /** Keep the callback installed only while both history and live follow are allowed. */
  readonly whenReadable: (id: SessionId, allowed: () => () => void) => () => void
  readonly report?: (error: unknown) => void
}

interface Acquisition {
  readonly reference: SessionReference
  readonly unsubscribe: () => void
}

/**
 * Follow actual main-view references rather than Host catalog ordering. Only
 * the active trajectory panel retains a Session, and its lifetime cannot
 * replace the Conversation's main reference or its input draft.
 */
export class RecentSessionController {
  private snapshot: RecentTrajectorySnapshot = { phase: 'none' }
  private readonly listeners = new Set<() => void>()
  readonly source: ObservableSnapshot<RecentTrajectorySnapshot> = {
    getSnapshot: () => this.snapshot,
    subscribe: (listener) => {
      this.listeners.add(listener)
      return () => { this.listeners.delete(listener) }
    },
  }
  private readonly unsubscribers: readonly (() => void)[]
  private mainIds = new Set<SessionId>()
  private recentId: SessionId | undefined
  private accessId: SessionId | undefined
  private disposeAccess: (() => void) | undefined
  private readable = false
  private acquisition: Acquisition | undefined
  private failedId: SessionId | undefined
  private active = true
  private enabled = true
  private reconciling = false
  private dirty = false

  /** @param options - Navigation, Session acquisition, and permission capabilities. */
  constructor(private readonly options: RecentSessionOptions) {
    this.unsubscribers = [
      options.sessions.list.subscribe(() => { this.reconcile() }),
      options.panelInfo.subscribe(() => { this.reconcile() }),
    ]
    this.reconcile()
  }

  /**
   * Allow or refuse Session acquisition without discarding the navigation memory.
   * Refusing releases the page-owned reference and its access guards immediately, so a
   * revoked feature stops live history/follow streams instead of only hiding the view;
   * granting again reacquires the remembered Session when the page is active.
   * @param enabled - whether the feature currently allows trajectory inspection.
   */
  setEnabled(enabled: boolean): void {
    if (!this.active || this.enabled === enabled) return
    this.enabled = enabled
    this.reconcile()
  }

  /** Release navigation observers, access guards, and the page-owned Session reference. */
  dispose(): void {
    if (!this.active) return
    this.active = false
    for (const unsubscribe of this.unsubscribers) unsubscribe()
    this.disposeAccess?.()
    this.disposeAccess = undefined
    this.release()
    this.publish({ phase: 'none' })
  }

  private reconcile(): void {
    if (!this.active) return
    this.dirty = true
    if (this.reconciling) return
    this.reconciling = true
    try {
      while (this.dirty && this.active) {
        this.dirty = false
        this.reconcileOnce()
      }
    } finally {
      this.reconciling = false
    }
  }

  private observeMain(list: SessionListState): void {
    const ids = Object.values(list.byId)
      .filter(row => (row.retainedBy.mainView ?? 0) > 0)
      .map(row => row.id)
    const entered = ids.filter(id => !this.mainIds.has(id))
    const selected = entered.at(-1)
      ?? (this.recentId !== undefined && ids.includes(this.recentId) ? this.recentId : ids.at(-1))
    this.mainIds = new Set(ids)
    if (selected === undefined || selected === this.recentId) return
    this.recentId = selected
    this.failedId = undefined
  }

  private reconcileOnce(): void {
    const list = this.options.sessions.list.getSnapshot()
    this.observeMain(list)
    if (!this.enabled) {
      // A feature revocation drops the retained Session (and with it the live
      // history/follow streams) immediately instead of waiting for navigation.
      // The remembered Session stays so a later grant can reacquire it.
      this.updateAccess(undefined)
      this.publish({ phase: 'none' })
      return
    }
    const id = this.recentId
    const summary = id === undefined ? undefined : list.byId[id]
    const selected = this.options.panelInfo.getSnapshot().activePanelId === this.options.panelId
    // The catalog owns ordinary Session existence. A discovered subagent may
    // legitimately be a retained fallback rather than a Host list member.
    const exists = summary !== undefined
      && (list.phase !== 'ready' || list.ids.includes(summary.id) || summary.origin === 'subagent')
    const desiredId = selected && exists ? id : undefined
    this.updateAccess(desiredId)
    const identity = id === undefined ? {} : { sessionId: id, title: summary?.displayTitle ?? id }
    if (id === undefined) {
      this.publish({ phase: list.phase === 'pending' ? 'loading' : 'none' })
      return
    }
    if (!exists) {
      this.publish({ ...identity, phase: list.phase === 'pending' ? 'loading' : 'unavailable' })
      return
    }
    if (!selected) {
      this.failedId = undefined
      this.publish({ ...identity, phase: summary.blank ? 'blank' : 'loading' })
      return
    }
    if (!this.readable || this.failedId === id) {
      this.release()
      this.publish({ ...identity, phase: 'unavailable' })
      return
    }
    if (this.acquisition === undefined) this.acquire(id)
    const acquisition = this.acquisition
    if (acquisition === undefined) {
      this.publish({ ...identity, phase: 'unavailable' })
      return
    }
    const snapshot = acquisition.reference.binding.session.getSnapshot()
    if (snapshot.removed || snapshot.openState === 'error') {
      this.failedId = id
      this.release()
      this.publish({ ...identity, phase: 'unavailable' })
      return
    }
    if (snapshot.openState !== 'open') {
      this.publish({ ...identity, phase: 'loading' })
      return
    }
    this.publish({
      ...identity,
      phase: snapshot.blank && !snapshot.running && !snapshot.awaitingFirstTurn ? 'blank' : 'ready',
      reference: acquisition.reference,
    })
  }

  private updateAccess(id: SessionId | undefined): void {
    if (id === this.accessId) return
    this.accessId = id
    const previous = this.disposeAccess
    this.disposeAccess = undefined
    this.readable = false
    previous?.()
    this.release()
    if (id === undefined) return
    this.disposeAccess = this.options.whenReadable(id, () => {
      this.readable = true
      this.reconcile()
      return () => {
        this.readable = false
        this.reconcile()
      }
    })
  }

  private acquire(id: SessionId): void {
    let reference: SessionReference | undefined
    try {
      reference = this.options.sessions.retain(id, { source: 'workspaceTrajectory' })
      const acquisition = {
        reference,
        unsubscribe: reference.binding.session.subscribe(() => { this.reconcile() }),
      }
      this.acquisition = acquisition
      void reference.ready.then(() => {
        if (this.acquisition === acquisition) this.reconcile()
      }, (error: unknown) => {
        if (this.acquisition !== acquisition || !this.active) return
        this.options.report?.(error)
        this.failedId = id
        this.release()
        this.reconcile()
      })
    } catch (error: unknown) {
      reference?.release()
      this.options.report?.(error)
      this.failedId = id
    }
  }

  private release(): void {
    const acquisition = this.acquisition
    if (acquisition === undefined) return
    this.acquisition = undefined
    acquisition.unsubscribe()
    acquisition.reference.release()
  }

  private publish(next: RecentTrajectorySnapshot): void {
    const previous = this.snapshot
    if (previous.phase === next.phase && previous.sessionId === next.sessionId
      && previous.title === next.title && previous.reference === next.reference) return
    this.snapshot = next
    notifySubscribers(this.listeners, '[workspace trajectory]')
  }
}
