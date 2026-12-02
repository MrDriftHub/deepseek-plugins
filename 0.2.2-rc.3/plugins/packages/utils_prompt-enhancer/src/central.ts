import type { IncomingMessage } from 'node:http'
import type { LlmChunk, LlmRequest, ModelSelection } from './enhance.js'
import { HttpError, type Capability, type CentralRoute } from './routes.js'
import type { Context } from './types.js'

interface Identity {
  readonly user: { readonly id: string }
  readonly session: { readonly id: string }
  readonly authorization: { readonly role: string; readonly version: number; readonly capabilities: readonly string[] }
}

interface UserAuth {
  identityOf(peer: Peer): Identity | undefined
}

interface Peer {
  readonly principal: { readonly kind: string }
  readonly signal: AbortSignal
}

interface Connection {
  admitConnection(request: IncomingMessage):
    | { readonly rejection: 401 | 403 }
    | { readonly peer: Peer; release(): Promise<void> }
}

interface CentralSettings {
  readonly writable: boolean
  describe(options: { redactSecrets: true }): readonly {
    readonly ns: string
    readonly value: Record<string, unknown>
    readonly revision: number
  }[]
  mutate(namespace: string, ops: Parameters<CentralRoute['mutateSettings']>[0], revision: number): Promise<void>
}

interface NativeModels {
  listProviders(): readonly { readonly id: string }[]
  listModels(provider: string): Promise<readonly { readonly id: string }[]>
  stream(request: LlmRequest): AsyncIterable<LlmChunk>
}

// Host Settings uses the Cordis entry id as its namespace.
const namespace = 'utils_prompt-enhancer'

export function centralRoutes(
  ctx: Context, selection: () => ModelSelection | undefined, defaultSelection: () => ModelSelection | undefined,
): CentralRoute {
  const settings = (): CentralSettings => {
    const service = ctx.get('settings') as CentralSettings | undefined
    if (!service) throw new HttpError(503, 'settings_unavailable', '中央配置服务暂未就绪')
    return service
  }
  const readSettings = (): ReturnType<CentralRoute['readSettings']> => {
    const service = settings()
    const form = service.describe({ redactSecrets: true }).find(entry => entry.ns === namespace)
    if (!form) throw new HttpError(503, 'settings_unavailable', '中央提示词优化设置暂未就绪')
    return { value: form.value, revision: form.revision, writable: service.writable }
  }
  return {
    selection,
    defaultSelection,
    readSettings,
    authorize(req, capability) {
      const connection = ctx.get('connection') as Connection | undefined
      if (!connection) throw new HttpError(503, 'auth_unavailable', '认证服务暂未就绪')
      const admission = connection.admitConnection(req)
      if ('rejection' in admission) {
        if (admission.rejection === 403) throw new HttpError(403, 'forbidden', '无法验证请求来源')
        throw new HttpError(401, 'authentication_required', '请登录后使用提示词优化')
      }
      const { peer } = admission
      let expected: Identity | undefined
      const check = () => {
        peer.signal.throwIfAborted()
        const authority = ctx.get('userAuth') as UserAuth | undefined
        if (authority === undefined && peer.principal.kind === 'owner' && expected === undefined) return
        const identity = peer.principal.kind === 'dshAccount' ? authority?.identityOf(peer) : undefined
        if (!identity) throw new HttpError(401, 'authentication_required', '请登录后使用提示词优化')
        if (!identity.authorization.capabilities.includes(capability)
          || (capability !== 'system.self.access' && identity.authorization.role !== 'admin')
          || (expected && (identity.user.id !== expected.user.id || identity.session.id !== expected.session.id
            || identity.authorization.version !== expected.authorization.version))) {
          throw new HttpError(403, 'forbidden', '当前账号无权执行此操作')
        }
        expected = identity
      }
      try { check() }
      catch (error) { void admission.release().catch(() => {}); throw error }
      return { check, signal: peer.signal, release: () => admission.release() }
    },
    async mutateSettings(ops, revision, check) {
      const { writable, value } = readSettings()
      if (!writable) throw new HttpError(403, 'settings_read_only', '中央设置当前只读')
      const keys = new Set<string>()
      for (const op of ops) {
        const key = Array.isArray(op?.path) && op.path.length === 1 ? op.path[0] : undefined
        if (op?.op !== 'set' || typeof key !== 'string' || !Object.hasOwn(value, key) || keys.has(key)
            || typeof op.value !== typeof value[key]) {
          throw new HttpError(400, 'invalid_settings', '无效的设置字段')
        }
        keys.add(key)
      }
      try {
        check()
        await settings().mutate(namespace, ops, revision)
      } catch (error) {
        if (error instanceof HttpError) throw error
        if ((error as { code?: string } | null)?.code === 'SETTINGS_CONFLICT') {
          throw new HttpError(409, 'settings_conflict', '设置已变更，请重新打开后再保存')
        }
        if ((error as { status?: number } | null)?.status === 429) {
          throw new HttpError(429, 'rate_limited', '操作过于频繁，请稍后再试')
        }
        throw new HttpError(400, 'invalid_settings', '中央服务未能保存设置，请检查填写的值')
      }
    },
  }
}

export async function* streamModel(ctx: Context, request: LlmRequest): AsyncGenerator<LlmChunk> {
  const models = ctx.get('llm') as NativeModels | undefined
  if (!models) throw new HttpError(503, 'model_unavailable', '中央模型服务暂未就绪')
  request.signal.throwIfAborted()
  if (!models.listProviders().some(provider => provider.id === request.provider)
    || !(await models.listModels(request.provider)).some(model => model.id === request.model)) {
    throw new HttpError(409, 'no_model', '当前会话没有可用的模型，请先选择模型')
  }
  request.signal.throwIfAborted()
  yield* models.stream(request)
}
