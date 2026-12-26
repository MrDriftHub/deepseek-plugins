// Pure arithmetic shared by the browser, settings validator and both runtime paths.
type PressurePolicy = {
  thresholdRatio: number
  headroomTokens?: number
  retainRatio?: number
  retainTokens?: number
  maxTokens?: number
}

export function autoHeadroom(window: number, output: number): number {
  return Math.max(1, Math.min(65_536, Math.floor(window / 16), Math.floor((window - output) / 2)))
}

export function summaryLimit(buffer: number, modelLimit?: number, explicit?: number) {
  return explicit ?? Math.min(buffer, modelLimit ?? buffer)
}

export function contextBudget(policy: PressurePolicy, window: number, output: number, summaryMax?: number) {
  const messages = window - output
  const buffer = policy.headroomTokens ?? autoHeadroom(window, output)
  const available = messages - buffer
  const trigger = Math.floor(Math.min(window * policy.thresholdRatio, available))
  // Retention constrains range selection. Summary tokens belong to a separate call.
  const retained = policy.retainTokens ?? Math.floor(messages * (policy.retainRatio ?? 0.16))
  const limit = summaryLimit(buffer, summaryMax, policy.maxTokens)
  return { window, output, messages, buffer, available, trigger, retained, limit }
}

export type ContextBudget = ReturnType<typeof contextBudget>

/** At equality the pressure engine runs. History search results must leave that last token free. */
export function toolAllowance(b: ContextBudget, policy: { tokens: number; percent: number }, used: number, auto: boolean) {
  if (![b.window, b.output, b.available, b.trigger, used, policy.tokens].every(Number.isSafeInteger)
    || !Number.isFinite(policy.percent) || b.window <= 0 || b.output < 0 || b.available <= 0 || used < 0) return 0
  const ceiling = auto ? b.trigger - 1 : b.available
  return Math.max(0, Math.min(policy.tokens, Math.floor(b.window * policy.percent / 100), ceiling - used))
}
