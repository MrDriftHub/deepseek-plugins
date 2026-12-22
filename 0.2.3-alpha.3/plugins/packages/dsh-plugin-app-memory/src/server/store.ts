import { randomUUID } from 'node:crypto'
import { deepFreeze } from '@deepseek-ai/dsh-util-values'
import type { Settings } from '../settings.ts'
import type { StoredDocument } from '../contracts/persistence.ts'
interface DocumentStore {
  read(): Promise<StoredDocument | undefined>
  save(expected: string, next: StoredDocument, authorize: () => void): Promise<boolean>
}
import { parseSettings } from '../validation.ts'

export async function openSettings(store: DocumentStore) {
  async function read() {
    const saved = await store.read()
    return deepFreeze(saved
      ? { revision: saved.revision, settings: parseSettings(saved.value) }
      : { revision: 'default', settings: { prompt: '', policies: [] } })
  }
  let published = await read()
  return {
    read: () => published,
    async save(revision: string, settings: Settings, authorize: () => void): Promise<boolean> {
      const next = { revision: randomUUID(), value: settings }
      const saved = await store.save(revision, next, authorize)
      published = saved ? deepFreeze({ revision: next.revision, settings }) : await read()
      return saved
    },
  }
}
