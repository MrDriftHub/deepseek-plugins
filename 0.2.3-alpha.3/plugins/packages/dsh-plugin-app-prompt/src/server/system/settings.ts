import type { PromptPersistence } from '../../contracts/persistence.js'
import { defaults, normalize, type Prompts } from '../../contracts/system.js'
import { openSettings } from '../settings.js'

export async function systemSettings(storage: PromptPersistence) {
  const validate = (value: unknown) => normalize(value as Prompts)
  const [ordinary, workspace] = await Promise.all([
    openSettings(storage.ordinary, defaults, validate),
    openSettings(storage.workspace, defaults, validate),
  ])
  return { ordinary, workspace }
}
export type SystemSettings = Awaited<ReturnType<typeof systemSettings>>
