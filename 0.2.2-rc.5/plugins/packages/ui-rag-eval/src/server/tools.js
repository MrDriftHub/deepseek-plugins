import { defineTool } from '@deepseek-ai/dsh-tools'
import { ensure, EvaluationError } from './protocol.js'

// Only invocations carrying the original authenticated Peer can enter RAG.
// A session owner ID by itself is not a grant to read evaluation records.
export function evaluationTool(ctx, app) {
  return defineTool({
    name: 'rag_evaluate',
    description: '在当前登录会话中管理自己的知识库测评。action 可选 libraries、dashboard、documents、questions、save、remove、candidates、estimate、run、cancel、removeRun、tasks、report、detail。题集按账号管理。dashboard 查询本人历史统计，days 可选 7、14、30 天，limit 按实际 Top K 筛选，libraryId 按期望文档所属库筛选。documents 和 save 需传期望文档所属的 libraryId。保存用 query、documentId、expected，修改或删除须传 id 和 revision。运行传 mode 和 limit，日常优先传 strategy=stratified、sampleSize=100，不传 strategy 沿用旧接口全量题集，可用 libraryIds 指定一个或多个已启用库，省略时检索全部已启用库。查看详情用 runId 与从 0 开始的 index。',
    parameters: {
      action: { type: 'string', required: true }, libraryId: { type: 'string' },
      libraryIds: { type: 'array', items: { type: 'string' }, description: '运行、预估、查找可选项使用，非空。与旧版单库模式 libraryId 互斥' },
      strategy: { type: 'string', description: 'run/estimate: stratified、random 传 sampleSize，specific 传 questionIds，documents 传 documentIds，incremental、full。repeat、resample、missed、retry、resume 传 sourceRunId。candidates 用 specific 或 documents 分页查找，返回选项 id。' },
      sampleSize: { type: 'integer' }, sourceRunId: { type: 'string' },
      questionIds: { type: 'array', items: { type: 'string' } }, documentIds: { type: 'array', items: { type: 'string' } },
      days: { type: 'integer' }, query: { type: 'string' }, documentId: { type: 'string' }, expected: { type: 'string' },
      id: { type: 'string' }, revision: { type: 'string' }, runId: { type: 'string' },
      mode: { type: 'string', description: 'hybrid / text / vector' }, limit: { type: 'integer' },
      keyword: { type: 'string' }, page: { type: 'integer' }, pageSize: { type: 'integer' },
      filter: { type: 'string', description: 'all / miss / error' }, index: { type: 'integer' },
    },
    output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const peer = 'invocation' in ctx ? ctx.invocation?.peer : undefined
      const session = exec.agent?.session?.id
      const owner = session && ctx.get('platform.sessionOwnership.v1')?.accountOfSession(session)
      ensure(peer && owner && ctx.get('userAuth')?.identityOf(peer)?.user.id === owner, 403, 'denied')
      try {
        ensure(!['generate', 'generation', 'reviewGeneration', 'dismissGeneration', 'saveGenerated', 'models'].includes(args.action), 400, 'invalid')
        const result = await app.execute(peer, args, exec.signal)
        // Monitoring permissions are UI state, not part of the tool contract.
        return args.action === 'libraries' ? { libraries: result.libraries, config: result.config } : result
      } catch (error) {
        if (error instanceof EvaluationError || exec.signal?.aborted) throw error
        if ([401, 403, 404].includes(error?.status)) throw new EvaluationError(403, 'denied')
        throw new EvaluationError(503, 'unavailable')
      }
    },
  })
}
