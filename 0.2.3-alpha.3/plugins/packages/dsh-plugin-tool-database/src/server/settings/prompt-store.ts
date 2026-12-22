import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { normalizePromptSettings } from '../../shared/prompt.js'
import type { DocumentStore } from '../../contracts/persistence.js'
import { InputError } from './validation.js'

export async function openPromptSettings(store: DocumentStore, initial: unknown, guideUrl: URL) {
  const guide = await readFile(guideUrl, 'utf8')
  const defaults = normalizePromptSettings({ guide })
  async function read() {
    const saved = await store.read()
    return { revision: saved?.revision ?? 'default', value: normalizePromptSettings(saved ? saved.value : initial, defaults) }
  }
  let state = await read()
  let queue: Promise<unknown> = Promise.resolve()
  return {
    defaults,
    get settings() { return state.value },
    async change(next: unknown, authorize: () => void) {
      const pending = queue.then(async () => {
        authorize()
        const updated = { revision: randomUUID(), value: normalizePromptSettings(next, state.value) }
        if (!await store.save(state.revision, updated, authorize)) {
          state = await read()
          throw new InputError('提示词已更新，请刷新后重试', 409)
        }
        state = updated
      })
      queue = pending.catch(() => undefined)
      return pending
    },
    settled: () => queue,
  }
}
