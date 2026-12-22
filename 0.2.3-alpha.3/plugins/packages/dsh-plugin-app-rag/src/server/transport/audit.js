import { RagError } from '../contracts/state.js'

// The public statistics bus carries counts only. Send business evidence directly
// to the optional audit service, without retaining a Peer or login session.
export function submit(ctx, event) {
  try {
    const pending = ctx.get('monitoring.events')?.record?.(event)
    pending?.catch?.(() => {})
  } catch { /* A missing observer must not change the operation. */ }
}

export function scope(service, actor, source, details = {}) {
  return {
    emit: service.audit, actorId: actor?.id || 'system', actorName: actor?.name,
    actorType: !actor ? 'system' : source === 'Tool' ? 'agent' : 'user', source, details,
  }
}

export function record(context, action, targetType, targetId, requestData, responseData, started, failure) {
  if (!context?.emit) return
  const { emit, ...identity } = context
  const status = !failure ? undefined : (failure instanceof RagError ? failure.status : failure.name === 'AbortError' ? 499 : 503)
  const error = !failure ? undefined : (failure instanceof RagError ? failure.message : status === 499 ? '操作已取消' : '操作失败')
  const background = ['Import', 'Index', 'Evaluation'].includes(identity.source)
  const code = failure?.name === 'TimeoutError' ? 'TIMEOUT'
    : status === 499 || responseData?.status === 'cancelled' ? 'CANCELLED' : undefined
  emit({
    ...identity, origin: background ? 'background' : 'plugin', code, action: 'rag.' + action, targetType, targetId, requestData, responseData: failure ? { ...responseData, error } : responseData,
    durationMs: Math.round(performance.now() - started), error, status,
    outcome: !failure ? 'success' : [401, 403].includes(status) ? 'deny' : 'failure',
  })
}

export async function tracked(context, action, targetType, targetId, requestData, work) {
  if (!context?.emit) return work()
  const start = performance.now()
  try {
    const result = await work()
    record(context, action, targetType, targetId, requestData, result, start)
    return result
  } catch (error) {
    record(context, action, targetType, targetId, requestData, undefined, start, error)
    throw error
  }
}

function pick(input, keys) {
  return Object.fromEntries(keys.filter(key => ['string', 'boolean', 'number'].includes(typeof input?.[key]))
    .map(key => [key, input[key]]))
}

export function requestFields(input) {
  return pick(input, ['id','action','name','description','enabled','visibility','libraryId','origin','path','jobId','revision'])
}

// Whitelist both the untrusted test draft and the committed configuration.
// The connection address, storage destination, secret references and keys are never copied.
export function settingFields(input) {
  return {
    ...pick(input, ['provider','model','dimension','check_embedding_ctx_length','engine','index','metric','schema',
      'spaces','blankLines','invalidCharacters','links','paths','strategy','size','overlap','childSize','childOverlap',
      'encoding','separator','threshold','mode','fusion','vectorWeight','vectorCandidates','textCandidates','readMaxCharacters','limit','text']),
    ...(Array.isArray(input?.rules) && { rules: input.rules.map(rule => pick(rule, ['pattern','flags','replacement'])) }),
  }
}

export function settingsData(config) {
  const job = config.modelSwitch
  return {
    revision: config.revision,
    ...Object.fromEntries(['model','rerank','store','cleaning','chunking','retrieval','prompt']
      .map(key => [key, settingFields(config[key])])),
    ...(job && { modelSwitch: { ...pick(job, ['id','status','total','completed','failed']), model: settingFields(job.model) } }),
  }
}
