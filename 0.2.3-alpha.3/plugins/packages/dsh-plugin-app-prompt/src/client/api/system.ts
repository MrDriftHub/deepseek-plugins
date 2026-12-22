import { exchange, jsonChange } from './request'
import { normalize, type Prompts, type Target } from '../../contracts/system'

export async function systemPrompts(target: Target, signal: AbortSignal, changes?: Partial<Prompts>) {
  const result = await exchange('/system/' + target, changes ? jsonChange('PUT', changes, signal) : { signal })
  return normalize(result.value as Prompts)
}
