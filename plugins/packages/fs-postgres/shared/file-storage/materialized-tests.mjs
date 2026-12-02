import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile, chmod } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join, relative, resolve } from 'node:path'
import test from 'node:test'

const fileMagic = Buffer.from('DSHWS1\0', 'ascii')
const directoryMagic = Buffer.from('DSHWD1\0', 'ascii')
const workspacePrefix = '.dsh/workspaces/v1/workspace/'
const testBase = fileURLToPath(new URL('../../../../../plugins/.cache/materialized-tests/', import.meta.url))

function fileFrame(content, mode = 0o644) {
  const header = Buffer.alloc(11)
  fileMagic.copy(header)
  header.writeUInt32BE(mode, 7)
  return Buffer.concat([header, Buffer.from(content)])
}

async function remoteFile(store, path) {
  const file = await store.get(workspacePrefix + path.replaceAll('\\', '/'), 4 * 1024 * 1024)
  if (!file) return undefined
  const bytes = Buffer.from(file.bytes)
  assert.equal(bytes.length >= 11, true, 'Managed files need a complete framing header.')
  assert.deepEqual(bytes.subarray(0, 7), fileMagic)
  return { ...file, bytes: bytes.subarray(11), mode: bytes.readUInt32BE(7) }
}

async function eventually(predicate, description, timeoutMs = 12000) {
  const end = Date.now() + timeoutMs
  let last
  while (Date.now() < end) {
    try { if (await predicate()) return } catch (error) { last = error }
    await new Promise(resolveWait => setTimeout(resolveWait, 50))
  }
  throw new Error(`Timed out waiting for ${description}.`, { cause: last })
}

/** Register the same real-backend materialization checks for each independent provider package. */
export function registerMaterializedTests({ provider, Context, ManagedFileSystem, createFixture, skip = false }) {
  async function setup(t, options = {}) {
    const native = await createFixture()
    await native.store.ready
    await mkdir(testBase, { recursive: true })
    const directory = await mkdtemp(join(testBase, `${provider}-`))
    const root = join(directory, 'workspace'), state = join(directory, 'state')
    const contexts = new Set()
    const config = {
      provider, workspaceRoot: root, stateDirectory: state, workspaceId: 'workspace',
      syncIntervalMs: 60000, maxSyncFileBytes: 2 * 1024 * 1024, maxSyncEntries: 1000, ...options,
    }
    async function mount(store = native.store) {
      const ctx = new Context()
      ctx.provide('sandboxPolicy', { defaultMode: 'workspace-write', resolve() { return { mode: 'workspace-write', workspaceRoot: root } } })
      contexts.add(ctx)
      class TestFileSystem extends ManagedFileSystem {
        constructor(context) { super(context, store, config) }
      }
      await ctx.plugin(TestFileSystem)
      await ctx.fs.ready
      assert.equal(ctx.fs.storageStatus.provider, provider)
      assert.equal(resolve(ctx.fs.storageStatus.root), resolve(root))
      assert.equal(ctx.fs.storageStatus.ready, true)
      return { ctx, fs: ctx.fs, async close() { try { await ctx.fiber.dispose() } finally { contexts.delete(ctx) } } }
    }
    t.after(async () => {
      // Failed-sync cases intentionally reject teardown; always release every fixture before deleting it.
      await Promise.allSettled([...contexts].map(ctx => ctx.fiber.dispose()))
      await native.cleanup()
      const child = relative(testBase, directory)
      assert.ok(child && !child.startsWith('..') && !child.includes(':'))
      await rm(directory, { recursive: true, force: true })
    })
    return { ...native, root, state, config, mount }
  }

  test(`${provider}: file tools and a real Node process share one durable workspace`, { skip }, async t => {
    const f = await setup(t), mounted = await f.mount(), fs = mounted.fs
    const target = await fs.resolve(join(f.root, 'source.txt'))
    await fs.writeText(target, 'from-file-tool\n', { kind: 'createIfAbsent' })
    assert.equal(fs.processPath(target), join(f.root, 'source.txt'))
    assert.equal(fs.fileUrl(target), pathToFileURL(join(f.root, 'source.txt')).href)
    const script = `const fs=require('node:fs');const path=require('node:path');const root=process.argv[1];if(fs.readFileSync(path.join(root,'source.txt'),'utf8')!=='from-file-tool\\n')throw new Error('file tool result unavailable');fs.writeFileSync(path.join(root,'source.txt'),'from-process\\n');fs.mkdirSync(path.join(root,'generated'));fs.writeFileSync(path.join(root,'generated','binary.bin'),Buffer.from([0,255,9,17]));fs.writeFileSync(path.join(root,'temporary.txt'),'remove-me');`
    const process = spawnSync(globalThis.process.execPath, ['-e', script, f.root], { cwd: f.root, encoding: 'utf8', timeout: 15000 })
    assert.equal(process.status, 0, process.stdout + process.stderr)
    await fs.flushStorage()
    assert.equal((await remoteFile(f.store, 'source.txt')).bytes.toString(), 'from-process\n')
    assert.deepEqual((await remoteFile(f.store, 'generated/binary.bin')).bytes, Buffer.from([0,255,9,17]))
    await rename(join(f.root, 'source.txt'), join(f.root, 'renamed.txt'))
    await rm(join(f.root, 'temporary.txt'))
    await fs.flushStorage()
    assert.equal(await remoteFile(f.store, 'source.txt'), undefined)
    assert.equal(await remoteFile(f.store, 'temporary.txt'), undefined)
    assert.equal((await remoteFile(f.store, 'renamed.txt')).bytes.toString(), 'from-process\n')
    await mounted.close()
  })

  test(`${provider}: a removed materialized directory restores files, binary content and empty directories`, { skip }, async t => {
    const f = await setup(t), first = await f.mount()
    await mkdir(join(f.root, 'empty'), { recursive: true })
    await writeFile(join(f.root, 'binary.bin'), Buffer.from([0,8,255,99]))
    await writeFile(join(f.root, 'run.sh'), '#!/bin/sh\necho restored\n')
    if (process.platform !== 'win32') await chmod(join(f.root, 'run.sh'), 0o755)
    await first.fs.flushStorage()
    const empty = await f.store.get(workspacePrefix + 'empty', 100)
    assert.ok(empty)
    assert.deepEqual(Buffer.from(empty.bytes).subarray(0, 7), directoryMagic)
    await first.close()
    await rm(f.root, { recursive: true, force: true })
    const second = await f.mount()
    assert.deepEqual(await readFile(join(f.root, 'binary.bin')), Buffer.from([0,8,255,99]))
    assert.equal((await stat(join(f.root, 'empty'))).isDirectory(), true)
    assert.equal(await second.fs.readText(await second.fs.resolve(join(f.root, 'run.sh'))), '#!/bin/sh\necho restored\n')
    if (process.platform !== 'win32') assert.equal((await stat(join(f.root, 'run.sh'))).mode & 0o111, 0o111)
    await second.close()
  })

  test(`${provider}: OS writes automatically reach storage and invalidate filesystem watches`, { skip }, async t => {
    const f = await setup(t, { syncIntervalMs: 30 }), mounted = await f.mount()
    let invalidated = false, watchError
    const watch = await mounted.fs.watch(await mounted.fs.resolve(f.root), error => {
      if (error) watchError = error
      else invalidated = true
    }, new AbortController().signal)
    t.after(watch)
    await writeFile(join(f.root, 'watched.txt'), 'written-outside-file-api')
    await eventually(async () => (await remoteFile(f.store, 'watched.txt'))?.bytes.toString() === 'written-outside-file-api', 'automatic durable synchronization')
    await eventually(() => invalidated, 'filesystem watch invalidation')
    assert.equal(watchError, undefined)
    await watch()
    await mounted.close()
  })

  test(`${provider}: populated nested directories survive repeated flush and fresh state recovery`, { skip }, async t => {
    const f = await setup(t), first = await f.mount()
    await mkdir(join(f.root,'outer','inner'),{recursive:true})
    await writeFile(join(f.root,'outer','inner','content.txt'),'nested durable bytes')
    for(let i=0;i<3;i++) await first.fs.flushStorage()
    assert.equal(await readFile(join(f.root,'outer','inner','content.txt'),'utf8'),'nested durable bytes')
    assert.ok((await f.store.list(workspacePrefix)).some(item=>item.key===workspacePrefix+'outer/inner/content.txt'))
    await first.close()
    await rm(f.root,{recursive:true,force:true})
    await rm(f.state,{recursive:true,force:true})
    const recovered=await f.mount()
    assert.equal(await readFile(join(f.root,'outer','inner','content.txt'),'utf8'),'nested durable bytes')
    await recovered.fs.flushStorage()
    assert.equal(await readFile(join(f.root,'outer','inner','content.txt'),'utf8'),'nested durable bytes')
    await recovered.close()
  })

  test(`${provider}: incomplete listings cannot erase known local files`, { skip }, async t => {
    const f=await setup(t)
    const omitted=new Proxy(f.store,{get(target,property){
      if(property==='list') return async(...args)=>(await target.list(...args)).filter(item=>!item.key.endsWith('/guarded.txt'))
      const value=Reflect.get(target,property,target)
      return typeof value==='function'?value.bind(target):value
    }})
    const mounted=await f.mount(omitted)
    await writeFile(join(f.root,'guarded.txt'),'must survive an omitted listing')
    for(let i=0;i<3;i++) await mounted.fs.flushStorage()
    assert.equal(await readFile(join(f.root,'guarded.txt'),'utf8'),'must survive an omitted listing')
    const entry=await f.store.head(workspacePrefix+'guarded.txt')
    await f.store.delete(entry.key,entry.version)
    await mounted.fs.flushStorage()
    await assert.rejects(readFile(join(f.root,'guarded.txt')),error=>error.code==='ENOENT')
    await mounted.close()
  })

  test(`${provider}: stale remote publication refuses overwrite and preserves local edits`, { skip }, async t => {
    const f = await setup(t), mounted = await f.mount()
    await writeFile(join(f.root, 'conflict.txt'), 'baseline')
    await mounted.fs.flushStorage()
    const old = await remoteFile(f.store, 'conflict.txt')
    await f.store.put(old.key, fileFrame('remote-edit'), { version: old.version })
    await writeFile(join(f.root, 'conflict.txt'), 'local-edit')
    await assert.rejects(mounted.fs.flushStorage(), error => error.code === 'FS_STALE_VERSION')
    assert.equal(await readFile(join(f.root, 'conflict.txt'), 'utf8'), 'local-edit')
    assert.equal((await remoteFile(f.store, 'conflict.txt')).bytes.toString(), 'remote-edit')
    assert.ok(mounted.fs.storageStatus.lastError)
  })

  test(`${provider}: failed publication survives teardown and remount without losing unsaved local bytes`, { skip }, async t => {
    const f = await setup(t)
    await f.store.put(workspacePrefix + 'pending.txt', fileFrame('baseline'), { absent: true })
    let fail = false
    const unreliable = {
      ready: f.store.ready,
      head: (...args) => f.store.head(...args), get: (...args) => f.store.get(...args),
      list: (...args) => f.store.list(...args), readRange: (...args) => f.store.readRange(...args),
      delete: (...args) => f.store.delete(...args), close: () => f.store.close(),
      put: (...args) => fail ? Promise.reject(new Error('Simulated temporary storage outage.')) : f.store.put(...args),
    }
    const first = await f.mount(unreliable)
    assert.equal(await readFile(join(f.root, 'pending.txt'), 'utf8'), 'baseline')
    fail = true
    await writeFile(join(f.root, 'pending.txt'), 'unsaved-local-edit')
    await assert.rejects(first.fs.flushStorage(), error => error.code === 'FS_IO_ERROR')
    await first.close().catch(() => {})
    assert.equal(await readFile(join(f.root, 'pending.txt'), 'utf8'), 'unsaved-local-edit')
    fail = false
    const second = await f.mount()
    assert.equal(await readFile(join(f.root, 'pending.txt'), 'utf8'), 'unsaved-local-edit')
    await second.fs.flushStorage()
    assert.equal((await remoteFile(f.store, 'pending.txt')).bytes.toString(), 'unsaved-local-edit')
    await second.close()
  })

  test(`${provider}: oversized OS files fail visibly and remain locally recoverable`, { skip }, async t => {
    const f = await setup(t, { maxSyncFileBytes: 64 }), mounted = await f.mount()
    const payload = Buffer.alloc(256, 0x61)
    await writeFile(join(f.root, 'oversized.bin'), payload)
    await assert.rejects(mounted.fs.flushStorage(), error => error.code === 'FS_TOO_LARGE')
    assert.deepEqual(await readFile(join(f.root, 'oversized.bin')), payload)
    assert.equal(await f.store.head(workspacePrefix + 'oversized.bin'), undefined)
    assert.ok(mounted.fs.storageStatus.lastError)
  })

  test(`${provider}: a directory symlink never uploads files outside the selected workspace`, { skip }, async t => {
    const f = await setup(t), mounted = await f.mount()
    const outside = join(f.root, '..', 'outside')
    await mkdir(outside)
    await writeFile(join(outside, 'private.txt'), 'must-stay-outside')
    try { await symlink(outside, join(f.root, 'escape'), process.platform === 'win32' ? 'junction' : 'dir') }
    catch (error) {
      if (['EPERM','EACCES','ENOTSUP'].includes(error.code)) { t.skip(`Host cannot create the symlink fixture (${error.code}).`); return }
      throw error
    }
    await assert.rejects(mounted.fs.flushStorage(), error => error.code === 'FS_SANDBOX_DENIED')
    assert.equal(await f.store.head(workspacePrefix + 'escape/private.txt'), undefined)
    assert.equal(await readFile(join(outside, 'private.txt'), 'utf8'), 'must-stay-outside')
  })
}
