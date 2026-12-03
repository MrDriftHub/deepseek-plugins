import { createHash } from 'node:crypto'
import { posix, win32 } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

function invalidPath(message) {
  return Object.assign(new Error(message), { code: 'BAD_ARGS' })
}

function relativeOutputPath(paths, cwd, candidate) {
  if (typeof candidate !== 'string' || !candidate) throw invalidPath('outputPath 必须是非空文件路径')
  const inputSegments = candidate.split(paths === win32 ? /[/\\]+/u : '/')
  if (/[\u0000-\u001f\u007f]/u.test(candidate) || candidate.startsWith('~')
    || inputSegments.includes('..') || (paths === posix && candidate.includes('\\'))) {
    throw invalidPath('outputPath 必须指向会话工作目录内的文件')
  }
  const relative = paths.relative(cwd, paths.resolve(cwd, candidate))
  const segments = relative.split(paths.sep)
  if (!relative || paths.isAbsolute(relative) || segments[0] === '..'
    || segments.some((segment, index) => segment.toLowerCase() === '.dsh'
      && segments[index + 1]?.toLowerCase() === 'attachment-inputs')) {
    throw invalidPath('outputPath 必须指向会话工作目录内的文件')
  }
  if (paths === win32 && segments.some(segment => /[:*?"<>|]|[. ]$/u.test(segment)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(segment))) {
    throw invalidPath('outputPath 包含 Windows 不支持的文件名')
  }
  return relative
}

/** Runs inside the selected execution provider. All file operations stay in that world. */
async function receiveOutput() {
  const { createHash, randomUUID } = require('node:crypto')
  const { constants, promises: fs } = require('node:fs')
  const paths = require('node:path')
  const { pipeline } = require('node:stream/promises')
  const { Transform } = require('node:stream')
  const [root, relative, byteCount, expectedHash] = process.argv.slice(1)
  const segments = relative.split(paths.sep)
  const leaf = segments.pop()
  const expectedBytes = Number(byteCount)
  if (!paths.isAbsolute(root) || !relative || paths.isAbsolute(relative)
    || [...segments, leaf].some(segment => !segment || segment === '.' || segment === '..')
    || !Number.isSafeInteger(expectedBytes) || expectedBytes <= 0 || !/^[0-9a-f]{64}$/u.test(expectedHash)) {
    throw new Error('无效的图表文件写入参数')
  }

  const cancelled = new AbortController()
  const abort = () => cancelled.abort()
  process.once('SIGTERM', abort)
  process.once('SIGINT', abort)
  const directoryHandles = []
  const useDirectoryHandles = process.platform === 'linux'
  const realDirectory = async directory => {
    const info = await fs.lstat(directory)
    if (!info.isDirectory() || paths.relative(directory, await fs.realpath(directory)) !== '') {
      throw new Error('图表输出目录已改变或包含链接')
    }
  }
  const openDirectory = async directory => {
    // Linux O_PATH pins the directory without asking the sandbox to list it.
    const pathOnly = 0o10000000
    const handle = await fs.open(directory, pathOnly | constants.O_DIRECTORY | constants.O_NOFOLLOW)
    directoryHandles.push(handle)
    return `/proc/self/fd/${handle.fd}`
  }
  const verifyDirectory = async (access, expected) => {
    if (useDirectoryHandles) {
      if (await fs.readlink(access) !== expected) throw new Error('图表输出目录已改变')
    } else {
      await realDirectory(expected)
    }
  }

  let temporary
  let ownsTemporary = false
  let file
  let identity
  try {
    let directory = root
    let access = useDirectoryHandles ? await openDirectory(directory) : directory
    await verifyDirectory(access, directory)
    for (const segment of segments) {
      const child = paths.join(access, segment)
      await verifyDirectory(access, directory)
      try { await fs.mkdir(child, { mode: 0o700 }) }
      catch (error) { if (error.code !== 'EEXIST') throw error }
      directory = paths.join(directory, segment)
      access = useDirectoryHandles ? await openDirectory(child) : child
      await verifyDirectory(access, directory)
    }
    const destination = paths.join(access, leaf)
    const verifyDestination = async () => {
      const existing = await fs.lstat(destination).catch(error => {
        if (error.code !== 'ENOENT') throw error
      })
      if (existing && !existing.isFile()) throw new Error('图表输出路径已有非普通文件')
    }
    await verifyDestination()
    await verifyDirectory(access, directory)
    temporary = paths.join(access, `.chart-${randomUUID()}.tmp`)
    file = await fs.open(temporary, 'wx', 0o600)
    ownsTemporary = true
    identity = await file.stat()
    const hash = createHash('sha256')
    let transferred = 0
    const checked = new Transform({ transform(chunk, _encoding, done) {
      transferred += chunk.length
      if (transferred > expectedBytes) return done(new Error('图表文件超过预期字节数'))
      hash.update(chunk)
      done(null, chunk)
    } })
    await pipeline(process.stdin, checked, file.createWriteStream(), { signal: cancelled.signal })
    if (transferred !== expectedBytes || hash.digest('hex') !== expectedHash) throw new Error('图表文件传输不完整')
    const written = await fs.lstat(temporary)
    if (!written.isFile() || written.dev !== identity.dev || written.ino !== identity.ino) {
      throw new Error('图表临时文件已改变')
    }
    await verifyDestination()
    await verifyDirectory(access, directory)
    cancelled.signal.throwIfAborted()
    await fs.rename(temporary, destination)
    ownsTemporary = false
  } finally {
    try {
      await file?.close().catch(() => {})
      if (ownsTemporary) {
        const remaining = await fs.lstat(temporary).catch(error => {
          if (error.code !== 'ENOENT') throw error
        })
        if (remaining && (identity === undefined || (remaining.dev === identity.dev && remaining.ino === identity.ino))) {
          await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error })
        }
      }
    } finally {
      await Promise.allSettled(directoryHandles.reverse().map(handle => handle.close()))
    }
  }
}

const receiver = `(${receiveOutput.toString()})().catch(error => { console.error(error.message); process.exitCode = 1 })`

/** Opens a single chart output capability scoped to the invoking Agent's working directory. */
export async function openWorkspaceOutput(ctx, exec) {
  const { agent, signal } = exec
  if (!agent?.session) throw new Error('图表文件需要在会话工作目录中保存')
  const { fs, sandbox, sandboxPolicy, subprocess, workingDirectory } = ctx
  const policy = sandboxPolicy.resolve({ session: agent.session })
  if (policy.mode === 'read-only') throw new Error('当前会话是只读模式，无法保存图表文件')
  const directory = await workingDirectory.ensure(agent, signal)
  const root = await fs.resolve(directory, { signal })
  const authorizedRoot = await fs.resolve(policy.workspaceRoot, { signal })
  if (!fs.contains(authorizedRoot, root) || (await fs.stat(root, signal))?.type !== 'directory') {
    throw new Error('图表会话工作目录不在允许写入的工作区内')
  }
  const cwd = fs.processPath(root)
  const { platform } = await subprocess.terminalEnvironment(signal)
  const paths = platform === 'windows' ? win32 : posix
  const writePolicy = {
    mode: 'workspace-write', workspaceRoot: cwd,
    ...(policy.sessionId === undefined ? {} : { sessionId: policy.sessionId }),
  }

  async function resolvePath(outputPath, extension) {
    const output = relativeOutputPath(paths, cwd, outputPath)
    const current = paths.extname(output).toLowerCase()
    if (current && current !== extension) {
      throw invalidPath(`outputPath 的扩展名 ${current} 与 format "${extension.slice(1)}" 不一致`)
    }
    const path = paths.join(cwd, current ? output : `${output}${extension}`)
    const target = await fs.resolve(path, { cwd, signal })
    if (!fs.contains(root, target) || paths.relative(path, fs.processPath(target)) !== '') {
      throw invalidPath('outputPath 包含链接或指向会话工作目录之外')
    }
    return path
  }

  async function write(path, bytes) {
    const relative = relativeOutputPath(paths, cwd, path)
    const localNode = fs.processPathFromHostPath?.(process.execPath)
    const node = localNode === undefined
      ? await subprocess.resolveExecutable('node', { PATH: '/usr/local/bin:/usr/bin:/bin' }, signal)
      : await subprocess.resolveExecutable(localNode, undefined, signal)
    const digest = createHash('sha256').update(bytes).digest('hex')
    const command = [node, '--input-type=commonjs', '-e', receiver, '--', cwd, relative, String(bytes.byteLength), digest]
    // The SSH receiver is a fixed file operation. It enforces the validated
    // workspace with directory handles, including on Docker bind mounts.
    const argv = localNode === undefined ? command : (await sandbox.confine(command, writePolicy, signal)).argv
    signal?.throwIfAborted()
    const processHandle = await subprocess.spawn({
      argv, cwd, signal, graceMs: 1_000,
      env: { NODE_OPTIONS: undefined, ...(localNode !== undefined && process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) },
      stdio: { stdin: 'pipe', stdout: { maxBytes: 1024 }, stderr: { maxBytes: 4096 } },
    })
    try {
      if (!processHandle.stdin) throw new Error('图表写入进程没有输入通道')
      const transfer = pipeline(Readable.from([bytes]), processHandle.stdin, { signal })
      const [outcome] = await Promise.all([processHandle.done, transfer])
      if (outcome.exitCode !== 0) {
        throw new Error(processHandle.collected.stderr?.readFrom(0).text.trim() || '图表文件未成功写入')
      }
    } catch (error) {
      processHandle.terminate()
      await processHandle.done.catch(() => {})
      throw error
    }
  }

  return { cwd, resolvePath, write }
}
