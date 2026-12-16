import { readFile, stat } from 'node:fs/promises'
import { Agent, request } from 'node:https'
import { join } from 'node:path'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { digest, fileReference } from './originals.js'
import { MAX_BYTES, ownerOf, RagError, requireValue } from '../state.js'

// DSH creates the namespace before a deployment can provision SSH. Allow
// setup on the next boot until the local service has received its first file.
// Losing SSH configuration must never redirect a write to another medium.
export async function connectOriginals(ctx, namespace, old, repo) {
  const config = repo.settings.get()
  let storage = config.originalStorage
  if (!storage || (storage === 'managed' && repo.docs.entries().next().done)) {
    const endpoint = await stat(dshHomePath('ui-rag-transport', 'endpoint')).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    const hasSSH = !storage && Array.from(repo.docs.entries()).some(([, doc]) => doc.storage === 'ssh')
    storage = endpoint || hasSSH ? 'ssh' : 'managed'
    if (storage !== config.originalStorage) await repo.settings.set({ ...config, originalStorage: storage })
  }
  if (storage === 'managed') return { ...old, storage }
  return sshOriginals(ctx, namespace, old)
}

// Only the central plugin has this client identity. The SSH workload receives
// neither the writer's private volume nor its TLS credentials.
function sshOriginals(ctx, namespace, old) {
  const dir = dshHomePath('ui-rag-transport')
  let connection
  async function load() {
    const [endpoint, ca, cert, key] = await Promise.all(['endpoint', 'ca.crt', 'client.crt', 'client.key']
      .map(name => readFile(join(dir, name))))
    const origin = new URL(endpoint.toString().trim())
    requireValue(origin.protocol === 'https:' && !origin.username && !origin.password &&
      !origin.search && !origin.hash && origin.pathname === '/', 503, 'SSH 主机的知识库文件服务地址无效')
    const agent = new Agent({ ca, cert, key, keepAlive: true, maxSockets: 8, minVersion: 'TLSv1.3' })
    return { origin, agent }
  }
  const base = '/originals/' + namespace
  async function call(method, path, headers, bytes, signal, optional = false) {
    connection ||= load().catch(() => {
      connection = undefined
      throw new RagError(503, '请配置 SSH 主机的知识库文件服务')
    })
    const { origin, agent } = await connection
    const active = AbortSignal.any([signal, AbortSignal.timeout(40000)])
    return new Promise((resolve, reject) => {
      const req = request(new URL(base + path, origin), { agent, signal: active, method, headers }, async res => {
        try {
          if (optional && res.statusCode === 404) { res.resume(); resolve(undefined); return }
          requireValue(res.statusCode === (method === 'GET' ? 200 : 204),
            res.statusCode === 409 ? 409 : 503, res.statusCode === 409 ? 'SSH 原件与登记内容冲突' : 'SSH 知识库文件服务暂不可用')
          const chunks = []
          let size = 0
          for await (const chunk of res) {
            size += chunk.length
            requireValue(size <= MAX_BYTES, 413, 'SSH 原件超过大小限制')
            chunks.push(chunk)
          }
          resolve(Buffer.concat(chunks, size))
        } catch (e) { res.destroy(); reject(e) }
      })
      req.on('error', () => reject(new RagError(503, '无法连接 SSH 主机的知识库文件服务')))
      req.end(bytes)
    })
  }
  function prepare(doc, visibility) {
    if (visibility !== 'private' || doc.sshHome) return doc
    const service = ctx.get('platform.workspaceExecution.v1')
    requireValue(service?.version === 1, 503, 'SSH 工作区身份尚未就绪')
    const account = service.identity(ownerOf(doc))
    requireValue(account?.accountId === ownerOf(doc), 409, '知识库所有者与 SSH 身份不符')
    const sshHome = account.kind === 'deployment-administrator' ? '/root' : '/home/' + account.username
    requireValue(sshHome === '/root' || /^\/home\/[a-z0-9][a-z0-9._-]{2,63}$/.test(sshHome)
      && sshHome !== '/home/root', 409, 'SSH 个人目录无效')
    return { ...doc, sshHome }
  }
  function file(method, doc, visibility, bytes, signal, optional = false) {
    const home = visibility === 'public' ? 'public' : prepare(doc, visibility).sshHome
    const headers = { 'x-rag-home': home, 'x-rag-sha256': doc.digest }
    if (bytes) headers['content-length'] = bytes.length
    return call(method, fileReference(doc).slice(4), headers, bytes, signal, optional)
  }
  async function readIfPresent(doc, visibility, signal) {
    const bytes = await file('GET', doc, visibility, undefined, signal, true)
    if (bytes) requireValue(bytes.length === doc.size && digest(bytes) === doc.digest, 409, 'SSH 原件未通过校验')
    return bytes
  }
  async function read(doc, visibility, signal) {
    const bytes = await readIfPresent(doc, visibility, signal)
    requireValue(bytes, 409, 'SSH 原件不存在')
    return bytes
  }
  async function write(doc, visibility, bytes, signal) {
    requireValue(bytes.length === doc.size && digest(bytes) === doc.digest, 409, '知识库原件校验失败')
    await file('PUT', doc, visibility, bytes, signal)
  }
  async function remove(doc, visibility, signal) {
    // A retired legacy record without a prepared home never started a private copy.
    if (visibility === 'private' && doc.retiredAt !== undefined && !doc.sshHome && doc.storage !== 'ssh') return
    await file('DELETE', doc, visibility, undefined, signal, true)
  }
  return {
    storage: 'ssh', prepare, read, readIfPresent, write, remove,
    async move(doc, from, to, signal) {
      const bytes = await readIfPresent(doc, from, signal)
      if (bytes) await write(doc, to, bytes, signal)
      await read(doc, to, signal)
      if (bytes) await remove(doc, from, signal)
    },
    async adopt(doc, signal) {
      let found = false
      for (const visibility of new Set([doc.visibility, doc.target].filter(Boolean))) {
        const sources = doc.storage === 'managed' ? [old] : [old, old.legacy]
        for (const source of sources) {
          const bytes = await source.readIfPresent(doc, visibility, signal)
          if (bytes) {
            await write(doc, visibility, bytes, signal)
            await read(doc, visibility, signal)
            await source.removeVerified(doc, visibility, signal)
            found = true
          }
        }
        if (!found && await readIfPresent(doc, visibility, signal)) found = true
      }
      requireValue(found, 409, '未找到可核对的知识库原件')
    },
    async removeLegacy(doc, signal) {
      for (const visibility of new Set([doc.visibility, doc.target].filter(Boolean))) {
        await old.removeVerified(doc, visibility, signal)
        if (!doc.storage) await old.legacy.removeVerified(doc, visibility, signal)
      }
    },
    async removeLibraryDirectories(library, signal) {
      await call('DELETE', '/' + library, {}, undefined, signal)
      await old.removeLibraryDirectories(library, signal)
    },
    async close() { (await connection?.catch(() => undefined))?.agent.destroy(); await old.close() },
  }
}
