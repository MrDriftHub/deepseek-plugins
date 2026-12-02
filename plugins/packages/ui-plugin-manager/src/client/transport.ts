import type { Context } from '@deepseek-ai/cordis'
import type {
  ChangeResult, PluginInstallLogChunk, PluginInstallProgress, PluginUpdateProgress,
  RemoteErrorCode, RemoteFailure, RemoteResult,
} from '@deepseek-ai/dsh-api-remotes/client'
import { randomUUID } from './official/uuid.ts'

export interface ManagerTransport {
  readonly pluginManager: Omit<Context['remote']['pluginManager'], 'listVersionExemptions' | 'setVersionExemption'>
  readonly pluginRegistryProbe: Pick<Context['remote']['pluginRegistryProbe'], 'fastest'>
}
const ROOT = '/system/api/plugin-manager/'
const unavailable = failure('gateway/internal', '插件管理暂不可用，请重试。')
const forbidden = failure('remote-access/denied', '仅管理员可以管理全局插件。')

interface ManagerEventListeners {
  changed(): void
  installLog(chunk: PluginInstallLogChunk): void
  installState(progress: PluginInstallProgress): void
  updateState(progress: PluginUpdateProgress): void
}

function subscribeManagerEvents(listeners: ManagerEventListeners): () => void {
  const stream = new EventSource(ROOT + 'events')

  function listen<Payload>(name: string, deliver: (payload: Payload) => void): void {
    stream.addEventListener(name, event => {
      let payload: Payload
      try { payload = JSON.parse((event as MessageEvent<string>).data) as Payload }
      catch { return }
      deliver(payload)
    })
  }

  stream.addEventListener('open', listeners.changed)
  stream.addEventListener('changed', listeners.changed)
  listen('install-log', listeners.installLog)
  listen('install-state', listeners.installState)
  listen('update-state', listeners.updateState)
  return () => stream.close()
}

/** Keep one connection while the panel or a local operation needs events. */
export function observeManagerEvents(
  sources: readonly { subscribe(listener: () => void): () => void }[],
  needed: () => boolean,
  listeners: ManagerEventListeners,
): () => void {
  let release: (() => void) | undefined
  let closing: ReturnType<typeof setTimeout> | undefined
  const sync = () => {
    if (needed()) {
      clearTimeout(closing)
      closing = undefined
      release ??= subscribeManagerEvents(listeners)
    } else if (release && closing === undefined) {
      // A settled install can still have terminal output in transit on this connection.
      closing = setTimeout(() => {
        closing = undefined
        release?.()
        release = undefined
      }, 1000)
    }
  }
  const stop = sources.map(source => source.subscribe(sync))
  sync()
  return () => {
    for (const unsubscribe of stop) unsubscribe()
    clearTimeout(closing)
    release?.()
  }
}

type Outcome<T> = RemoteResult<T>
function failure(code: RemoteErrorCode, message: string, details: unknown = {}): RemoteFailure {
  return Object.assign(new Error(message), { code, details, isDSHRemoteError: true }) as RemoteFailure
}

export function createManagerTransport(onDenied: () => void, signal: AbortSignal, send: typeof fetch = (url, init) => fetch(url, init)): ManagerTransport {
  async function request<T>(name: string, args?: object, operation?: AbortSignal): Promise<Outcome<T>> {
    if (signal.aborted) return { ok: false, error: unavailable }
    const rpcId = randomUUID()
    // The official removal can unload this client before its package operation settles.
    const requestSignal = name === 'removeBundle' ? AbortSignal.timeout(180_000)
      : operation === undefined ? signal : AbortSignal.any([signal, operation])
    try {
      const response = await send(ROOT + name, {
        method: 'POST', cache: 'no-store', credentials: 'same-origin', redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'client-request', rpcId, method: 'pluginManager/' + name, payload: args === undefined ? {} : { args } }),
        signal: requestSignal,
      })
      if (response.status === 401 || response.status === 403) {
        if (!signal.aborted) onDenied()
        return { ok: false, error: forbidden }
      }
      if (!response.ok) return { ok: false, error: unavailable }
      const reply = await response.json() as { type?: string; rpcId?: string; result?:
        { ok: true; value: T } | { ok: false; error?: { code?: string; message?: string; details?: unknown } } }
      if (reply?.type !== 'server-response' || reply.rpcId !== rpcId || typeof reply.result?.ok !== 'boolean') {
        return { ok: false, error: unavailable }
      }
      if (reply.result.ok) return reply.result
      const error = reply.result.error
      if (error?.code === 'gateway/forbidden' || error?.code === 'remote-access/denied') {
        if (!signal.aborted) onDenied()
        return { ok: false, error: forbidden }
      }
      if (typeof error?.code !== 'string' || typeof error.message !== 'string') return { ok: false, error: unavailable }
      return { ok: false, error: failure(error.code as RemoteErrorCode, error.message, error.details) }
    } catch {
      return { ok: false, error: unavailable }
    }
  }

  return {
    pluginManager: {
      listBundles: () => request('listBundles'),
      listPlugins: () => request('listPlugins'),
      registries: () => request('registries'),
      readBundleDetail: (name, language, options) => request('readBundleDetail', { name, language, options }),
      inspect: (spec, options, operation) => request('inspect', { spec, options }, operation),
      listVersions: (name, options) => request('listVersions', { name, options }),
      setBundleEnabled: (name, enabled) => request('setBundleEnabled', { name, enabled }),
      setPluginEnabled: (entryId, enabled) => request('setPluginEnabled', { entryId, enabled }),
      async removeBundle(name) {
        const result = await request<ChangeResult>('removeBundle', { name })
        if (result.ok && (result.value?.target !== name || result.value.stage !== 'remove')) {
          return { ok: false, error: unavailable }
        }
        return result
      },
      installBundle: (spec, options) => request('installBundle', { spec, options }),
      updateBundle: (name, version, options) => request('updateBundle', { name, version, options }),
      waitForInstall: requestId => request('waitForInstall', { requestId }),
      cancelInstall: requestId => request('cancelInstall', { requestId }),
    },
    // The platform owns registry selection. Never let the personal Host probe a registry for a global install.
    pluginRegistryProbe: { fastest: () => Promise.resolve({ ok: true, value: null }) },
  }
}
