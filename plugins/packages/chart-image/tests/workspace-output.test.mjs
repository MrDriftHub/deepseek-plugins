import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { Writable } from 'node:stream'
import test from 'node:test'

import { openWorkspaceOutput } from '../src/workspace-output.js'

async function fixture(t, { mode = 'workspace-write', shortenWrite = false, remote = false } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-chart-output-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const workspace = join(root, 'workspace')
  const outside = join(root, 'outside')
  await Promise.all([mkdir(workspace), mkdir(outside)])
  const session = {}
  const exec = { agent: { session }, signal: new AbortController().signal }
  const policy = { mode, workspaceRoot: workspace, sessionId: 'chart-output-test-session' }
  const calls = []

  const ctx = {
    workingDirectory: {
      async ensure(agent) {
        assert.equal(agent, exec.agent)
        return workspace
      },
    },
    fs: {
      async resolve(path, options) { return resolve(options?.cwd ?? workspace, path) },
      processPath(target) { return target },
      processPathFromHostPath(path) { return remote ? undefined : path },
      contains(parent, child) {
        const difference = relative(parent, child)
        return !isAbsolute(difference) && difference !== '..' && !difference.startsWith('../')
      },
      async stat(path) {
        const info = await lstat(path).catch(error => {
          if (error.code !== 'ENOENT') throw error
        })
        return info && { type: info.isDirectory() ? 'directory' : 'file' }
      },
    },
    sandboxPolicy: {
      resolve(options) {
        assert.equal(options.session, session)
        return policy
      },
    },
    sandbox: {
      async confine(argv, selectedPolicy) {
        calls.push({ kind: 'confine', policy: selectedPolicy })
        return { argv, enforcement: 'full', denialSignatures: [], runnerFailureRules: [] }
      },
    },
    subprocess: {
      async terminalEnvironment() { return { platform: 'posix' } },
      async resolveExecutable(name) {
        assert.equal(name, remote ? 'node' : process.execPath)
        return process.execPath
      },
      spawn(spec) {
        calls.push({ kind: 'spawn', cwd: spec.cwd, stdin: spec.stdio.stdin })
        const child = spawn(spec.argv[0], spec.argv.slice(1), { cwd: spec.cwd, stdio: ['pipe', 'ignore', 'pipe'] })
        let stderr = ''
        child.stderr.setEncoding('utf8')
        child.stderr.on('data', value => { stderr += value })
        const done = new Promise((resolve, reject) => {
          child.once('error', reject)
          child.once('close', (exitCode, signal) => resolve({ exitCode, signal }))
        })
        let stdin = child.stdin
        if (shortenWrite) {
          stdin = new Writable({
            write(chunk, _encoding, done) {
              child.stdin.write(chunk.subarray(1), done)
            },
            final(done) { child.stdin.end(done) },
          })
        }
        return {
          stdin,
          collected: { stderr: { readFrom: offset => ({ text: stderr.slice(offset), nextOffset: stderr.length, lossy: false }) } },
          done,
          terminate: () => child.kill(),
        }
      },
    },
    get(name) { return this[name] },
  }
  return { ctx, exec, workspace, outside, policy, calls }
}

test('passes the sandbox policy and writes the exact bytes through the session subprocess', async t => {
  const { ctx, exec, workspace, policy, calls } = await fixture(t)
  const storage = await openWorkspaceOutput(ctx, exec)
  assert.equal(storage.cwd, workspace)
  const path = await storage.resolvePath('figures/chart', '.png')
  assert.equal(path, join(workspace, 'figures', 'chart.png'))
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255])
  await storage.write(path, image)
  assert.deepEqual(await readFile(path), image)
  assert.deepEqual(await readdir(join(workspace, 'figures')), ['chart.png'])
  assert.deepEqual(calls, [
    { kind: 'confine', policy },
    { kind: 'spawn', cwd: workspace, stdin: 'pipe' },
  ])
})

test('keeps the previous chart and removes the temporary file if transfer is incomplete', async t => {
  const { ctx, exec, workspace, calls } = await fixture(t, { shortenWrite: true, remote: true })
  const storage = await openWorkspaceOutput(ctx, exec)
  const path = await storage.resolvePath('chart.png', '.png')
  const previous = Buffer.from([137, 80, 78, 71, 13])
  await writeFile(path, previous)
  await assert.rejects(() => storage.write(path, Buffer.from([137, 80, 78, 71, 255])))
  assert.equal(calls.filter(call => call.kind === 'spawn').length, 1)
  assert.equal(calls.filter(call => call.kind === 'confine').length, 0)
  assert.deepEqual(await readFile(path), previous)
  assert.deepEqual(await readdir(workspace), ['chart.png'])
})

test('rejects outside-workspace paths before spawning a writer', async t => {
  const { ctx, exec, outside, calls } = await fixture(t)
  const storage = await openWorkspaceOutput(ctx, exec)
  await assert.rejects(() => storage.resolvePath('../outside/chart.png', '.png'))
  await assert.rejects(() => storage.resolvePath(join(outside, 'chart.png'), '.png'))
  assert.deepEqual(await readdir(outside), [])
  assert.deepEqual(calls, [])
})

test('rejects a symlinked destination directory inside the workspace', async t => {
  const { ctx, exec, workspace, outside } = await fixture(t)
  const storage = await openWorkspaceOutput(ctx, exec)
  await symlink(outside, join(workspace, 'figures'), 'dir')
  await assert.rejects(async () => {
    const path = await storage.resolvePath('figures/chart.png', '.png')
    await storage.write(path, Buffer.from([137, 80, 78, 71]))
  })
  assert.deepEqual(await readdir(outside), [])
})

test('denies writes in read-only mode without opening a subprocess', async t => {
  const { ctx, exec, workspace, calls } = await fixture(t, { mode: 'read-only', remote: true })
  await assert.rejects(async () => {
    const storage = await openWorkspaceOutput(ctx, exec)
    const path = await storage.resolvePath('chart.png', '.png')
    await storage.write(path, Buffer.from([137, 80, 78, 71]))
  })
  assert.deepEqual(await readdir(workspace), [])
  assert.deepEqual(calls, [])
})
