// Plain data shared by the Host, preset and browser. No model credentials.
export type Route = { provider: string; model: string }
export type ModelInfo = Route & {
  providerName: string
  name: string
  contextWindow?: number
  maxTokens?: number
}
export type Policy = Route & {
  auto: boolean
  thresholdRatio: number
  headroomTokens?: number
  retainRatio?: number
  retainTokens?: number
  summarizationProvider?: string
  summarizationModel?: string
  maxTokens?: number
  compactionRetries: number
  maxOverflowRetries: number
}
export type Settings = { prompt: string; policies: Policy[] }
export type Snapshot = { revision: string; settings: Settings; models: ModelInfo[]; defaultPrompt: string }

export const maxPromptLength = 16_000
export const routeKey = ({ provider, model }: Route) => JSON.stringify([provider, model])
export const defaults = ({ provider, model }: Route): Policy => ({
  provider, model, auto: true, thresholdRatio: 0.8, retainRatio: 0.16,
  compactionRetries: 1, maxOverflowRetries: 1,
})

// Preserve the original ceiling on large windows. Leave room for both the
// output and the recent conversation even when the adapter reserves most of W.
export function autoHeadroom(window: number, output: number): number {
  return Math.max(1, Math.min(65_536, Math.floor(window / 16), Math.floor((window - output) / 2)))
}

export function preview(policy: Policy, source: ModelInfo, summary?: ModelInfo) {
  const window = source.contextWindow ?? 0
  const budget = window - (source.maxTokens ?? 0)
  const buffer = policy.headroomTokens ?? autoHeadroom(window, source.maxTokens ?? 0)
  const trigger = Math.floor(Math.min(window * policy.thresholdRatio, budget - buffer))
  const retained = policy.retainTokens ?? Math.floor(budget * (policy.retainRatio ?? 0.16))
  const limit = policy.maxTokens ?? Math.min(buffer, summary?.maxTokens ?? buffer)
  const errors: Partial<Record<'model' | 'threshold' | 'buffer' | 'keep' | 'summary' | 'limit' | 'retry' | 'overflow', string>> = {}
  const count = (v: number) => Number.isSafeInteger(v) && v >= 0
  if (!window) errors.model = '请先在模型设置中填写上下文窗口。'
  else if (budget <= 0) errors.model = '模型的最大输出须小于上下文窗口。'
  if (!(policy.thresholdRatio > 0 && policy.thresholdRatio <= 1)) errors.threshold = '触发比例须大于 0 且不超过 100%。'
  if (!count(buffer)) errors.buffer = '请输入非负整数。'
  else if (!errors.model && buffer >= budget) errors.buffer = '预留须小于扣除最大输出后的可用窗口。'
  else if (!errors.model && !errors.threshold && trigger < 1) errors.threshold = '触发点至少为 1 Token。'
  if (policy.retainRatio !== undefined && !(policy.retainRatio > 0 && policy.retainRatio < policy.thresholdRatio)) {
    errors.keep = '保留比例须大于 0 且低于触发比例。'
  } else if (policy.retainTokens !== undefined && !count(policy.retainTokens)) errors.keep = '请输入非负整数。'
  else if (!errors.model && !errors.buffer && !errors.threshold && retained >= trigger) errors.keep = '保留量须小于预计触发点。'
  if (!summary) errors.summary = '请选择可用的摘要模型。'
  else if (!count(limit) || !limit) errors.limit = !buffer ? '预留为 0 时请填写摘要输出上限。' : '请输入正整数。'
  else if (summary.maxTokens && limit > summary.maxTokens) errors.limit = '不能超过摘要模型的最大输出。'
  else if (policy.summarizationModel && summary.contextWindow && trigger + limit >= summary.contextWindow) {
    errors.summary = '摘要模型窗口不足，请降低触发比例或更换模型。'
  }
  if (!count(policy.compactionRetries)) errors.retry = '请输入非负整数。'
  if (!count(policy.maxOverflowRetries)) errors.overflow = '请输入非负整数。'
  return { buffer, trigger, retained, limit, errors }
}
