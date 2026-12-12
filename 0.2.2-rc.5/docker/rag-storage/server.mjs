// Run on the SSH execution host, in the writer's separate filesystem namespace.
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, link, lstat, mkdir, open, readFile, readdir, realpath, rmdir, unlink } from 'node:fs/promises'
import { createServer } from 'node:https'
import { dirname, join } from 'node:path'

const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}'
const id = new RegExp('^' + uuid + '$')
const name = new RegExp('^' + uuid + '\\.(pdf|docx|doc|csv|pptx|md|txt)$')
const pending = new RegExp('^\\.pending-' + uuid + '$')
const member = /^[a-z0-9][a-z0-9_.-]{2,63}$/
const limit = 8 * 1024 * 1024
const namespace = process.env.RAG_NAMESPACE
const credentials = '/run/rag-identity'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function requireThat(condition, status) {
  if (!condition) throw Object.assign(new Error('Storage request rejected'), { status })
}
function space(value) {
  if (value === 'public') return '/home/.rag'
  if (value === '/root') return '/root/.rag'
  const user = value?.startsWith('/home/') && value.slice(6)
  requireThat(user && member.test(user) && user !== 'root' && !user.includes('\n'), 400)
  return '/home/' + user + '/.rag'
}
async function directory(path, mode, create) {
  if (create) {
    await mkdir(path, { mode }).catch(error => { if (error.code !== 'EEXIST') throw error })
  }
  requireThat((await lstat(path)).isDirectory() && await realpath(path) === path, 409)
}
async function fileBytes(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = await file.stat()
    requireThat(stat.isFile() && stat.size > 0 && stat.size <= limit, 409)
    return await file.readFile()
  } finally { await file.close() }
}
async function syncDirectory(path) {
  const handle = await open(path, constants.O_DIRECTORY)
  try { await handle.sync() } finally { await handle.close() }
}
async function put(path, bytes, digest, shared) {
  requireThat(bytes.length > 0 && bytes.length <= limit && sha(bytes) === digest, 422)
  const parent = dirname(path)
  const stage = join(parent, '.pending-' + randomUUID())
  const handle = await open(stage, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(bytes)
      await handle.chmod(shared ? 0o444 : 0o400)
      await handle.sync()
    } finally { await handle.close() }
    try { await link(stage, path) }
    catch (error) {
      if (error.code !== 'EEXIST') throw error
      requireThat(sha(await fileBytes(path)) === digest, 409)
    }
  } finally { await unlink(stage) }
  await syncDirectory(parent)
}
async function spaces() {
  const entries = await readdir('/home', { withFileTypes: true })
  return ['/home/.rag', '/root/.rag', ...entries.filter(entry => entry.isDirectory() && member.test(entry.name))
    .map(entry => space('/home/' + entry.name))]
}
async function purge(library) {
  for (const base of await spaces()) {
    const folder = join(base, library)
    try { await directory(folder, 0, false) } catch (e) { if (e.code === 'ENOENT') continue; throw e }
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      requireThat(entry.isFile() && (name.test(entry.name) || pending.test(entry.name)), 409)
      await unlink(join(folder, entry.name))
    }
    await rmdir(folder)
    await syncDirectory(base)
  }
}
async function receive(req) {
  const length = Number(req.headers['content-length'])
  requireThat(Number.isSafeInteger(length) && length > 0 && length <= limit, 413)
  let size = 0
  const parts = []
  for await (const part of req) {
    size += part.length
    requireThat(size <= length, 413)
    parts.push(part)
  }
  requireThat(size === length, 400)
  return Buffer.concat(parts, size)
}
async function handle(req, res) {
  const parts = req.url.split('/')
  requireThat(parts[0] === '' && parts[1] === 'originals' && parts[2] === namespace, 404)
  const [, , , library, filename] = parts
  if (parts.length === 3 && req.method === 'HEAD') return res.writeHead(204).end()
  requireThat(id.test(library) && library.length === 36, 400)
  if (parts.length === 4 && req.method === 'DELETE') {
    await purge(library)
    return res.writeHead(204).end()
  }
  requireThat(parts.length === 5 && name.test(filename), 400)
  const home = req.headers['x-rag-home'], base = space(home)
  const writing = req.method === 'PUT', shared = home === 'public'
  const mode = shared ? 0o755 : 0o700
  if (!shared) await directory(dirname(base), 0o700, writing)
  await directory(base, mode, writing)
  const folder = join(base, library), path = join(folder, filename)
  await directory(folder, mode, writing)
  if (req.method === 'GET') {
    const bytes = await fileBytes(path)
    return res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.length }).end(bytes)
  }
  const digest = req.headers['x-rag-sha256']
  requireThat(typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest), 400)
  if (writing) await put(path, await receive(req), digest, shared)
  else if (req.method === 'DELETE') {
    requireThat(sha(await fileBytes(path)) === digest, 409)
    await unlink(path)
    await syncDirectory(folder)
  } else requireThat(false, 405)
  res.writeHead(204).end()
}

requireThat(namespace?.length === 36 && id.test(namespace), 500)
// An existing volume must remain paired with its original business namespace.
const marker = '/home/.dsh-rag-namespace'
try {
  const file = await open(marker, 'wx', 0o600)
  try { await file.writeFile(namespace); await file.sync() } finally { await file.close() }
  await syncDirectory('/home')
} catch (error) { if (error.code !== 'EEXIST') throw error }
requireThat(await readFile(marker, 'utf8') === namespace, 500)
await directory('/home/.rag', 0o755, true)
await chmod('/home/.rag', 0o755)
await directory('/root/.rag', 0o700, true)
await chmod('/root/.rag', 0o700)
// No earlier worker remains after restart. Discard only our uncommitted stages.
for (const base of await spaces()) {
  const libraries = await readdir(base, { withFileTypes: true }).catch(e => { if (e.code === 'ENOENT') return []; throw e })
  for (const lib of libraries.filter(entry => entry.isDirectory() && id.test(entry.name))) {
    const folder = join(base, lib.name)
    for (const entry of await readdir(folder, { withFileTypes: true }))
      if (entry.isFile() && pending.test(entry.name)) await unlink(join(folder, entry.name))
  }
}
const server = createServer({
  cert: await readFile(join(credentials, 'server.crt')), key: await readFile(join(credentials, 'server.key')),
  ca: await readFile(join(credentials, 'ca.crt')), requestCert: true, rejectUnauthorized: true,
  minVersion: 'TLSv1.3', requestTimeout: 35000, headersTimeout: 10000, maxHeaderSize: 4096,
}, (req, res) => {
  handle(req, res).catch(error => {
    if (!res.headersSent) res.writeHead(error.status || (error.code === 'ENOENT' ? 404 : 503), { 'Connection': 'close' })
    res.end()
  })
})
server.listen(8443, '0.0.0.0')
