import type { Context } from '@deepseek-ai/cordis'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Hit, Library } from './api'

export const ragSlots = {
  'rag.home.actions': { kind: 'list', scope: 'root' },
  'rag.library.actions': { kind: 'list', scope: 'root' },
  'rag.search.actions': { kind: 'list', scope: 'root' },
  'rag.search.hit.actions': { kind: 'list', scope: 'root' },
  'rag.page': { kind: 'keyed', scope: 'root' },
} as const

type Slot<K extends keyof typeof ragSlots, Owner> = typeof ragSlots[K] & { owner: Owner }
type LibraryInfo = Readonly<Pick<Library, 'id' | 'name' | 'visibility' | 'owned'>>
export interface SearchInfo {
  readonly query: string
  readonly requestId: string
  readonly scope: Readonly<{ kind: 'enabled' | 'selected'; libraryIds: readonly string[] }>
  readonly hits: readonly Readonly<Hit>[]
}
interface Action {
  openPage(key: string, params?: unknown): void
}
interface SearchScope {
  library?: LibraryInfo
  search: SearchInfo
}
interface HitScope extends SearchScope {
  hit: Readonly<Hit>
  rank: number
}
type Origin = Partial<HitScope>

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'rag.home.actions': Slot<'rag.home.actions', Action>
    'rag.library.actions': Slot<'rag.library.actions', Action & { library: LibraryInfo }>
    'rag.search.actions': Slot<'rag.search.actions', Action & SearchScope>
    'rag.search.hit.actions': Slot<'rag.search.hit.actions', Action & HitScope>
    'rag.page': Slot<'rag.page', Origin & { params?: unknown; back(): void }>
  }
}

export function extensionPages(ctx: Context) {
  return {
    subscribe: (update: () => void) => ctx.slots.subscribe('rag.page', update),
    entry: (key: string) => ctx.slots.entriesOfSlot('rag.page').find(item => item.options.key === key),
  }
}
type Pages = ReturnType<typeof extensionPages>
export type ExtensionProps = PropsRenderSlots<keyof typeof ragSlots> & { pages: Pages }

export function libraryInfo({ id, name, visibility, owned }: Library): LibraryInfo {
  return Object.freeze({ id, name, visibility, owned })
}

interface Route {
  key: string
  entry: object
  origin: Origin
  params?: unknown
}

export function useExtensionPage(pages: Pages, library?: Library, search?: SearchInfo) {
  const [route, setRoute] = useState<Route>()
  const container = useRef<HTMLElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const back = useCallback(() => setRoute(active => active === route ? undefined : active), [route])
  // A replacement with the same key must never inherit the old page's parameters.
  const entry = useSyncExternalStore(pages.subscribe, () => route && pages.entry(route.key))
  const source = route?.origin
  const page = route && route.entry === entry &&
    (!source?.search || source.search === search) &&
    (!source?.library || (source.library.id === library?.id && !library.deleting && !library.closing))
    ? route : undefined

  useLayoutEffect(() => {
    if (page) {
      if (!container.current?.contains(document.activeElement)) container.current?.focus()
    } else if (route) back()
    else if (trigger.current) {
      trigger.current.focus({ preventScroll: true })
      trigger.current = null
    }
  }, [page, route, back])

  function actions<T extends Origin>(origin: T) {
    return Object.freeze({
      ...origin,
      openPage(key: string, params?: unknown) {
        const entry = pages.entry(key)
        if (!entry) return
        trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        setRoute({ key, entry, origin, params })
      },
    })
  }
  return { page, actions, back, container }
}
