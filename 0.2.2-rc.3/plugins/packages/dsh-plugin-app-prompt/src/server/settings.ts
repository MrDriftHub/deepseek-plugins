import { committedSettings, type PromptAudit } from './audit.js'
import type { PromptStore } from '../contracts/persistence.js'
import { HttpError } from './http/error.js'

// The synchronous reader is required by chat.prompt. Publish only committed writes.
export async function openSettings<T extends object>(store: PromptStore, initial: T, validate: (value: unknown) => T) {
  const decode = (value: unknown) => value === undefined ? initial : validate(value)
  let value = decode(await store.read())
  let pending = Promise.resolve()
  function save(changes: Record<string, unknown>, authorize: () => void, audit?: PromptAudit) {
    const keys = Object.keys(changes)
    if (!keys.length || keys.some(key => !Object.hasOwn(initial, key))) {
      throw new HttpError(400, 'invalid_settings', '请检查提示词配置的字段')
    }
    const operation = pending.then(async () => {
      authorize()
      let base = value
      const saved = await store.update(current => {
        base = decode(current)
        try { return validate({ ...base, ...changes }) }
        catch { throw new HttpError(400, 'invalid_settings', '请检查提示词配置的字段和值') }
      }, authorize)
      value = validate(saved)
      if (audit) committedSettings(audit, keys, base, value)
      return value
    })
    pending = operation.then(() => {}, () => {})
    return operation
  }
  return { get: () => value, save }
}
