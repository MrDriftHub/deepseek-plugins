import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import { createAccountResourceReads, pluginDetailFilePath } from '../lib/account-resource-reads.js'

const requireFromCli = createRequire(import.meta.resolve('@deepseek-ai/dsh/package.json'))
const requireFromWeb = createRequire(requireFromCli.resolve('@deepseek-ai/dsh-web-app/package.json'))
const sessionLog = await import(requireFromWeb.resolve('@deepseek-ai/dsh-session-log-export'))
const deliverables = await import(requireFromWeb.resolve('@deepseek-ai/dsh-client-ui-deliverables'))
const managerPath = requireFromCli.resolve('@deepseek-ai/dsh-plugin-manager')
const { PluginManager } = await import(managerPath)
const { npmFileSourceOrder } = await import(createRequire(managerPath).resolve('@deepseek-ai/dsh-plugin-detail'))

function request(path, method = 'GET') {
  return new Request(new URL(path, 'http://127.0.0.1:3080'), { method })
}

async function fixture(t) {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const connection = new HostConnectionService(ctx, [])
  const carrier = connection.createSharedFetchHandler('/api')
  const owners = new Map([['a-session', 'a'], ['b-session', 'b']])
  const admin = new Set()
  const settingsRead = new Set()
  const reads = []
  let waitForRead
  ctx.provide('commands', { register: () => () => {} })
  ctx.provide('sessionQuery', { async readSession(id) {
    reads.push(id)
    await waitForRead?.()
    return { events: [{ type: 'session/title', data: { title: id } }] }
  } })
  ctx.provide('sessionController', {})
  ctx.provide('workspaceFiles', {})
  ctx.provide('fs', {})
  ctx.provide('sandboxPolicy', {})
  ctx.provide('workspaceChanges', {
    summary: (sessionId, seq) => ({ turn: seq, total: 1, added: 1, deleted: 0, files: [{ path: `${sessionId}.txt` }] }),
    diff: async (sessionId, seq, index) => ({ kind: 'text', path: `${sessionId}-${seq}-${index}.txt`, hunks: [] }),
  })
  ctx.provide('userAuth', {
    identityOf: peer => peer.signal.aborted ? undefined : { user: { id: peer.principal.accountId }, session: { id: peer.principal.sessionId } },
    authorizeSession(login, capability) {
      const id = login.slice(0, -'-login'.length)
      if (capability !== 'platform.settings.read' || !settingsRead.has(id)) return undefined
      return { user: { id }, authorization: { role: admin.has(id) ? 'admin' : 'member' } }
    },
  })
  ctx.provide('platform.sessionOwnership.v1', { version: 1, ownsSession: (account, session) => owners.get(session) === account })
  await ctx.plugin(sessionLog).await()
  await ctx.plugin(deliverables).await()

  const read = createAccountResourceReads(ctx, connection)
  const account = id => connection.createPeer({ principal: { kind: 'dshAccount', accountId: id, sessionId: `${id}-login` } })
  return {
    ctx, account, owners, reads, carrier, connection, admin, settingsRead,
    read: (peer, path, method) => read(request(path, method), peer, carrier),
    setReadWait: wait => { waitForRead = wait },
  }
}

test('published exact read routes return original results only for the owned Session', async t => {
  const { account, read, carrier, reads } = await fixture(t)
  const first = account('a')
  const second = account('b')
  const markdown = '/api/session.markdown?sessionId=a-session'
  assert.equal((await carrier.fetch(request(markdown), first)).status, 403)

  const response = await read(first, markdown)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(await response.text(), '# a-session\n')
  assert.equal((await read(first, markdown, 'HEAD')).body, null)
  assert.equal(await (await read(second, '/api/session.markdown?sessionId=b-session')).text(), '# b-session\n')

  const summary = '/api/changes.summary?seq=2&sessionId=b-session'
  const diff = '/api/changes.diff?index=0&seq=2&sessionId=b-session'
  assert.deepEqual(await (await read(second, summary)).json(), { turn: 2, files: [{ path: 'b-session.txt' }], total: 1, added: 1, deleted: 0 })
  assert.deepEqual(await (await read(second, diff)).json(), { kind: 'text', path: 'b-session-2-0.txt', hunks: [] })
  await assert.rejects(read(second, markdown), { status: 403 })
  await assert.rejects(read(first, summary), { status: 403 })
  await assert.rejects(read(first, diff), { status: 403 })
  assert.deepEqual(reads, ['a-session', 'a-session', 'b-session'])
})

test('both description image routes preserve the published reader and require a live administrator read grant', async t => {
  const { account, admin, settingsRead, ctx, read, connection, carrier } = await fixture(t)
  const dir = await mkdtemp(join(tmpdir(), 'dsh-auth-detail-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const bundle = 'test-image-bundle'
  const packageDir = join(dir, 'node_modules', bundle)
  const document = 'docs/README.md'
  const asset = '<svg xmlns="http://www.w3.org/2000/svg"/>'
  await mkdir(join(packageDir, 'docs'), { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'test-profile', dependencies: { [bundle]: '1.0.0' } }))
  await writeFile(join(packageDir, 'package.json'), JSON.stringify({ name: bundle, version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
  await writeFile(join(packageDir, 'cordis.patch.yml'), '[]\n')
  await writeFile(join(packageDir, 'docs', 'preview.svg'), asset)
  const outside = join(dir, 'outside.svg')
  await writeFile(outside, '<svg data-secret="outside-fixture"/>')
  await symlink(outside, join(packageDir, 'docs', 'linked.svg'))
  ctx.provide('profileContext', { name: 'web', dir, installAnchor: fileURLToPath(import.meta.resolve('@deepseek-ai/dsh/package.json')), startedBundles: [] })
  new PluginManager(ctx, PluginManager.Config({}))

  const stockPath = '/api/plugin-manager/detail-file'
  const query = new URLSearchParams({ bundle, document, path: 'preview.svg', sources: 'unpkg,jsdelivr,npmmirror' })
  const peer = account('admin')
  const member = account('member')
  admin.add('admin')
  settingsRead.add('member')
  await assert.rejects(read(member, `${pluginDetailFilePath}?${query}`), { status: 403 })
  await assert.rejects(read(peer, `${pluginDetailFilePath}?${query}`), { status: 403 })
  settingsRead.add('admin')
  assert.equal((await carrier.fetch(request(`${stockPath}?${query}`), peer)).status, 403)
  for (const path of [stockPath, pluginDetailFilePath]) {
    const response = await read(peer, `${path}?${query}`)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'image/svg+xml')
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.match(response.headers.get('content-security-policy'), /sandbox; default-src 'none'/u)
    assert.equal(await response.text(), asset)
  }
  assert.deepEqual(npmFileSourceOrder(['jsdelivr', 'unpkg'], ['npmmirror', 'unpkg']), ['unpkg', 'jsdelivr'])
  await assert.rejects(read(peer, `${pluginDetailFilePath}?${query}&sources=npmmirror`), { status: 400 })
  await assert.rejects(read(peer, `${pluginDetailFilePath}?${query}&other=1`), { status: 400 })
  assert.equal(await read(peer, `${pluginDetailFilePath}?${query}`, 'POST'), undefined)
  for (const invalidPath of ['../../../outside.svg', 'linked.svg', 'file.html']) {
    query.set('path', invalidPath)
    const response = await read(peer, `${pluginDetailFilePath}?${query}`)
    assert.equal(response.status, 404)
    assert.doesNotMatch(await response.text(), /outside-fixture/u)
  }
  query.set('path', 'preview.svg')
  const readWithRevocation = createAccountResourceReads(ctx, connection)
  await assert.rejects(readWithRevocation(request(`${pluginDetailFilePath}?${query}`), peer, {
    ...carrier,
    async fetch(upstream, owner) {
      assert.equal(new URL(upstream.url).pathname, stockPath)
      assert.equal(new URL(upstream.url).searchParams.get('sources'), 'unpkg,jsdelivr,npmmirror')
      const result = await carrier.fetch(upstream, owner)
      settingsRead.delete('admin')
      return result
    },
  }), { status: 403 })
  settingsRead.add('admin')
  await peer.dispose()
  await assert.rejects(read(peer, `${pluginDetailFilePath}?${query}`), { status: 403 })
})

test('exact permits reject ambiguous inputs and preserve normal handling of all other routes', async t => {
  const { account, read, connection, carrier, reads } = await fixture(t)
  const peer = account('a')
  const anonymous = connection.createPeer({ principal: { kind: 'dshAnonymous' } })
  const markdown = '/api/session.markdown?sessionId=a-session'
  await assert.rejects(read(anonymous, markdown), { status: 403 })
  for (const path of [
    `${markdown}&sessionId=b-session`, `${markdown}&extra=1`, '/api/session.markdown?sessionId=',
    '/api/changes.summary?sessionId=a-session&seq=1&seq=2', '/api/changes.summary?sessionId=a-session&seq=1%0A',
    '/api/changes.diff?sessionId=a-session&seq=9007199254740992&index=0',
    '/api/changes.diff?sessionId=a-session&seq=1', '/api/changes.diff?sessionId=a-session&seq=1&index=-1',
  ]) await assert.rejects(read(peer, path), { status: 400 })
  assert.equal(await read(peer, markdown, 'POST'), undefined)
  assert.equal((await carrier.fetch(request(markdown, 'POST'), peer)).status, 404)
  assert.equal(await read(peer, '/api/changes.open?sessionId=a-session&seq=1&index=0'), undefined)
  assert.equal(await read(peer, '/api/session.export?sessionId=a-session'), undefined)
  assert.equal(await read(peer, '/api/changes.summary?sessionId=a-session&seq=1', 'HEAD'), undefined)
  assert.deepEqual(reads, [])
})

test('a revoked login or ownership change blocks an in-flight result', async t => {
  const { account, owners, read, setReadWait } = await fixture(t)
  const peer = account('a')
  const markdown = '/api/session.markdown?sessionId=a-session'
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  setReadWait(() => { started.resolve(); return finish.promise })
  const pending = read(peer, markdown)
  await started.promise
  owners.delete('a-session')
  finish.resolve()
  await assert.rejects(pending, { status: 403 })

  owners.set('a-session', 'a')
  const nextStarted = Promise.withResolvers()
  const nextFinish = Promise.withResolvers()
  setReadWait(() => { nextStarted.resolve(); return nextFinish.promise })
  const secondPending = read(peer, markdown)
  await nextStarted.promise
  await peer.dispose()
  nextFinish.resolve()
  await assert.rejects(secondPending)
  await assert.rejects(read(peer, markdown), { status: 403 })
})
