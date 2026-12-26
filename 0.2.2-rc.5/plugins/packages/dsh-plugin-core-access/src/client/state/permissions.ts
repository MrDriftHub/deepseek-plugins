export interface Authorization {
  getSnapshot(): {
    ready: boolean
    scope: string
    deploymentAdministrator: boolean
    state: { enabled: boolean; approval: string }
  } | undefined
  subscribe(listener: () => void): () => void
}

export function createState(auth: Authorization) {
  let stream: EventSource | undefined
  const listeners = new Set<() => void>()
  const changes = new Set<(sections: readonly string[]) => void>()
  let keys = new Set<string>()
  let snapshot: Readonly<{ ready: boolean; revision: number; keys: readonly string[] }> =
    Object.freeze({ ready: false, revision: 0, keys: Object.freeze([]) })
  function publish(next: string[], ready = false) {
    // A scope or an independent grant source can change without changing the keys.
    if (!ready && !snapshot.ready) return
    keys = new Set(next)
    snapshot = Object.freeze({ ready, revision: snapshot.revision + 1, keys: Object.freeze([...keys]) })
    for (const listener of listeners) listener()
  }
  function clear() {
    const previous = stream
    stream = undefined
    previous?.close()
    publish([])
  }
  function sync() {
    clear()
    const session = auth.getSnapshot()
    if (!session?.ready || session.scope !== 'session' || !session.state.enabled
      || session.state.approval !== 'approved') return
    const source = stream = new EventSource('/api/access/events')
    source.onmessage = ({ data }) => {
      if (source !== stream) return
      let next: unknown
      try { next = JSON.parse(data) } catch { publish([]); return }
      if (Array.isArray(next) && next.every(key => typeof key === 'string')) publish(next, true)
      else publish([])
    }
    source.addEventListener('management', event => {
      if (source !== stream || !snapshot.ready) return
      let sections: unknown
      try { sections = JSON.parse(event.data) } catch { return }
      if (!Array.isArray(sections)) return
      const visible = Object.freeze(sections.filter(key => keys.has(key)))
      if (visible.length) for (const listener of changes) listener(visible)
    })
    source.onerror = () => { if (source === stream) publish([]) }
  }
  return {
    subscribeManagement(listener: (sections: readonly string[]) => void) {
      changes.add(listener)
      return () => { changes.delete(listener) }
    },
    service: Object.freeze({
      getSnapshot: () => snapshot,
      can: (key: string) => keys.has(key),
      // Rebuild only this plugin's surfaces on changes in its own permission tree.
      when(key: string, mount: () => () => void) {
        const prefix = key.split('.')[0] + '.'
        let previous = ''
        let release: (() => void) | undefined
        const sync = () => {
          const next = keys.has(key) ? [...keys].filter(item => item.startsWith(prefix)).sort().join(' ') : ''
          if (next === previous) return
          release?.()
          release = undefined
          previous = next
          if (next) release = mount()
        }
        sync()
        listeners.add(sync)
        return () => { listeners.delete(sync); release?.() }
      },
      subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    }),
    start() {
      const unsubscribe = auth.subscribe(sync)
      sync()
      return () => { unsubscribe(); clear(); listeners.clear(); changes.clear() }
    },
  }
}
