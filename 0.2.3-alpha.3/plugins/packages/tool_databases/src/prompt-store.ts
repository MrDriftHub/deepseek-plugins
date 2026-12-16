/**
 * 提示词设置的持久化。
 *
 * 与连接文件同一套做法：串行写、临时文件 + 原子重命名、权限 0600；
 * 落盘成功后才切换内存值，避免"页面显示已保存、实际没写进去"。
 * @module dsh-db/prompt-store
 */

import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { normalizePromptSettings, type PromptSettings } from './prompt.js'

/** 默认存放位置：与连接文件同目录。 */
export function promptFile(explicit = ''): string {
  return resolve(explicit || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'storages', 'dsh-db-prompt.json'))
}

/**
 * 打开提示词设置。
 * @param file - 文件路径。
 * @param initial - 配置里的初始值；文件存在时以文件为准。
 * @returns 读取当前值、串行写入、以及等待写入完成的方法。
 */
export async function openPromptSettings(file: string, initial: unknown) {
  const guide = await readFile(new URL('../defaults/database-guide.md', import.meta.url), 'utf8')
  const defaults = normalizePromptSettings({ guide })
  let settings = normalizePromptSettings(initial, defaults)
  try {
    // 旧文件缺少 guide 时采用默认值。已保存的空字符串表示不注入。
    settings = normalizePromptSettings(JSON.parse(await readFile(file, 'utf8')), defaults)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }

  let queue: Promise<unknown> = Promise.resolve()
  return {
    defaults,
    get settings(): PromptSettings {
      return settings
    },
    async change(next: unknown, authorize: () => void) {
      const pending = queue.then(async () => {
        authorize()
        const normalized = normalizePromptSettings(next, settings)
        await mkdir(dirname(file), { recursive: true, mode: 0o700 })
        const temp = `${file}.${randomUUID()}.tmp`
        try {
          await writeFile(temp, JSON.stringify(normalized, null, 2), { mode: 0o600, flag: 'wx' })
          await rename(temp, file)
        } catch (error) {
          try {
            await unlink(temp)
          } catch (cleanup) {
            if ((cleanup as NodeJS.ErrnoException).code !== 'ENOENT') {
              throw new AggregateError([error, cleanup], '保存提示词及清理临时文件失败')
            }
          }
          throw error
        }
        settings = normalized
      })
      queue = pending.catch(() => undefined)
      await pending
    },
    settled: () => queue,
  }
}
