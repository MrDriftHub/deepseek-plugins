import { EvaluationError } from './protocol.js'

// Keep audit optional and independent of the task's own transaction or lifecycle.
export function submit(ctx, event) {
  try {
    ctx.get('monitoring.events')?.record?.(event)?.catch?.(() => {})
  } catch { /* An unavailable observer must not affect the response. */ }
}

export function errorCode(error) {
  if (error instanceof EvaluationError) return error.code
  if ([401, 403, 404].includes(error?.status)) return 'denied'
  return error?.name === 'AbortError' ? 'cancelled' : 'unavailable'
}

const actions = new Set(['save', 'saveGenerated', 'remove', 'generate', 'dismissGeneration',
  'run', 'cancel', 'removeRun', 'questions', 'tasks', 'report', 'detail', 'reviewGeneration'])

export async function executeAudited(ctx, app, peer, req, res, input, signal) {
  const action = input?.action
  if (!actions.has(action)) return app.execute(peer, input, signal)
  const operation = action === 'save' ? (input.id ? 'edit' : 'create') : action
  const id = input.runId ?? input.id ?? input.jobId ?? input.documentId
  const event = {
    req, res, action: 'evaluation.' + operation, actorId: peer?.principal?.accountId,
    targetType: ['run','cancel','removeRun','tasks'].includes(action) ? '测评任务'
      : ['report','detail'].includes(action) ? '测评报告' : action === 'questions' ? '测评数据集'
      : ['generate','dismissGeneration','reviewGeneration'].includes(action) ? '出题任务' : '测评问题',
    targetId: typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id) ? id : undefined,
    requestData: { action },
  }
  // The observer reads the completed event when the HTTP response finishes.
  // Only validated business parameters are copied, never raw headers or request bodies.
  submit(ctx, event)
  try {
    const result = await app.execute(peer, input, signal, event)
    event.responseData = result
    event.targetId = result?.id ?? result?.task?.id ?? result?.jobId ?? event.targetId
    if (action === 'generate' && result.id) event.details.taskId = result.id
    if (action === 'run' || result?.task?.id) event.details.runId = event.targetId
    return result
  } catch (error) {
    event.code = errorCode(error)
    event.responseData = { error: event.code }
    throw error
  }
}

// Jobs can outlive the HTTP response. Carry only server-verified identity and job IDs.
export function record(scope, action, targetType, targetId, requestData, responseData, started, error) {
  scope.audit?.({
    action: 'evaluation.' + action, actorId: scope.owner, source: 'Evaluation', targetType, targetId,
    origin: 'background', code: error, requestData, responseData, error, durationMs: Math.round(performance.now() - started),
    details: { taskId: scope.taskId, runId: scope.runId },
    outcome: !error ? 'success' : ['denied','access'].includes(error) ? 'deny' : 'failure',
  })
}
