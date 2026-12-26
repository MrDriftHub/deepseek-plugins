import { preview, routeKey, type Policy, type ModelInfo } from '../../settings.ts'

const percent = (fraction: number) => String(Number((fraction * 100).toFixed(8)))
export const format = (v: number) => v.toLocaleString('en-US')
const count = (s: string) => /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(s.trim()) ? Number(s.replace(/,/g, '')) : NaN
const ratio = (s: string) => /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(s.trim()) ? Number(s) / 100 : NaN
export function draft(policy: Policy) {
  return {
    auto: policy.auto, threshold: percent(policy.thresholdRatio),
    manual: policy.headroomTokens !== undefined,
    buffer: policy.headroomTokens === undefined ? '' : format(policy.headroomTokens),
    fixed: policy.retainTokens !== undefined, tokens: format(policy.retainTokens ?? 0),
    fraction: percent(policy.retainRatio ?? 0.16),
    summary: policy.summarizationModel && policy.summarizationProvider
      ? routeKey({ provider: policy.summarizationProvider, model: policy.summarizationModel }) : '',
    limit: policy.maxTokens === undefined ? '' : format(policy.maxTokens),
    retry: String(policy.compactionRetries), overflow: String(policy.maxOverflowRetries),
  }
}
export type Draft = ReturnType<typeof draft>

export function calculate(data: Draft, source: ModelInfo, models: ModelInfo[]) {
  const target = data.summary ? models.find(m => routeKey(m) === data.summary) : source
  const policy: Policy = {
    provider: source.provider, model: source.model, auto: data.auto, thresholdRatio: ratio(data.threshold),
    ...(data.manual && { headroomTokens: count(data.buffer) }),
    ...(data.fixed ? { retainTokens: count(data.tokens) } : { retainRatio: ratio(data.fraction) }),
    ...(data.summary && target && { summarizationProvider: target.provider, summarizationModel: target.model }),
    ...(data.limit.trim() && { maxTokens: count(data.limit) }),
    compactionRetries: count(data.retry), maxOverflowRetries: count(data.overflow),
  }
  return { policy, ...preview(policy, source, target) }
}
