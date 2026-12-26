import type { Prompts } from '../../contracts/system.js'

interface Section { name: string; order: number; text: string; complete?: boolean; retire?: boolean }
export interface Orders { getSectionOrder(position: 'HARNESS_IDENTITY' | 'DEPLOYMENT_PERSONA_PREFIX'): number }

export function sections(orders: Orders, value: Prompts): Section[] {
  const result: Section[] = []
  const prefix = orders.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX')
  if (value.framework.text) result.push({
    name: 'harness:identity', order: orders.getSectionOrder('HARNESS_IDENTITY'), text: value.framework.text,
  })
  if (value.assistant.text) result.push({ name: 'deployment:persona-prefix', order: prefix, text: value.assistant.text })
  if (value.additional) result.push({ name: 'app-prompt:additional', order: prefix + 1, text: value.additional })
  return result
}
