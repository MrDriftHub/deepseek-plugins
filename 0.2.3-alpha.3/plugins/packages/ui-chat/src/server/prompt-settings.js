import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { defaults, normalize } from '../prompts.ts'

// Only the authenticated platform administrator can configure this deployment.
export function mayManagePrompts(identity) {
  const auth = identity?.authorization
  return auth?.role === 'admin' && auth.capabilities.includes('platform.settings.read')
    && auth.capabilities.includes('platform.settings.write')
}

async function readBody(req) {
  const buffers = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 160 * 1024) throw Error('Request too large')
    buffers.push(chunk)
  }
  const { revision, prompts } = JSON.parse(Buffer.concat(buffers).toString('utf8'))
  if (typeof revision !== 'string') throw Error('Missing revision')
  return { revision, prompts: normalize(prompts) }
}

export async function promptSettings(home = process.env.DSH_HOME || join(homedir(), '.dsh')) {
  // policyStore.init() creates this private directory before we start.
  const path = join(home, 'storages', 'ui-chat', 'prompts.json')
  let current = { revision: 'default', prompts: defaults }
  try {
    const saved = JSON.parse(await readFile(path, 'utf8'))
    if (typeof saved.revision !== 'string') throw Error('Invalid Chat prompt revision')
    current = { revision: saved.revision, prompts: normalize(saved.prompts) }
  } catch (error) {
    if (error.code !== 'ENOENT') throw Error('普通对话提示词配置读取失败')
  }
  let writing = false
  return {
    current: () => current.prompts,
    async handle(req, res, allowed) {
      const finish = status => {
        if (status !== 200) return res.writeHead(status).end()
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(current))
      }
      if (!allowed()) return finish(403)
      if (req.method === 'GET') return finish(200)
      if (req.method !== 'PUT') return finish(405)
      if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return finish(415)
      let input
      try { input = await readBody(req) } catch { return finish(400) }
      if (writing || input.revision !== current.revision) return finish(409)
      const next = { revision: randomUUID(), prompts: input.prompts }
      const tmp = path + '.' + next.revision
      writing = true
      try {
        await writeFile(tmp, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
        if (!allowed()) return finish(403)
        await rename(tmp, path)
        current = next
        return finish(200)
      } catch {
        return finish(500)
      } finally {
        writing = false
        if (current !== next) await unlink(tmp).catch(() => {})
      }
    },
  }
}
