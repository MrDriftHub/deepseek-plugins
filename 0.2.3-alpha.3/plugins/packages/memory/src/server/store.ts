import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { deepFreeze } from '@deepseek-ai/dsh-util-values'
import type { Settings } from '../settings.ts'
import { parseSettings } from '../validation.ts'

interface Document {
  revision: string
  settings: Settings
}

async function load(path: string): Promise<Document> {
  let content: string
  try {
    content = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return { revision: 'default', settings: { prompt: '', policies: [] } }
  }
  const saved = JSON.parse(content)
  if (typeof saved?.revision !== 'string' || !saved.revision) throw new Error('Invalid memory settings revision')
  // Do not require a live provider to restore policies after a restart.
  return { revision: saved.revision, settings: parseSettings(saved.settings) }
}

/** One deployment-wide document shared by all preset engines on this Host. */
export async function openSettings() {
  const path = dshHomePath('storages', 'memory', 'settings.json')
  let published = deepFreeze(await load(path))
  return {
    read: () => published,
    async save(revision: string, settings: Settings, authorize: () => void): Promise<boolean> {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      return withFileLock(path, async () => {
        const latest = await load(path)
        if (latest.revision !== revision) {
          published = deepFreeze(latest)
          return false
        }
        const next = deepFreeze({ revision: randomUUID(), settings })
        authorize()
        await writeFileAtomic(path, JSON.stringify(next) + '\n', { mode: 0o600, dirMode: 0o700 })
        published = next
        return true
      })
    },
  }
}
