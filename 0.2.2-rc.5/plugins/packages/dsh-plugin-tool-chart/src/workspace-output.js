import { posix, win32 } from 'node:path'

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
    || segments.some(segment => segment.toLowerCase() === '.session')) {
    throw invalidPath('outputPath 必须指向会话工作目录内的文件')
  }
  if (paths === win32 && segments.some(segment => /[:*?"<>|]|[. ]$/u.test(segment)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(segment))) {
    throw invalidPath('outputPath 包含 Windows 不支持的文件名')
  }
  return relative
}

/** Opens a single chart output capability scoped to the invoking Agent's working directory. */
export async function openWorkspaceOutput(ctx, exec) {
  const { agent, signal } = exec
  if (!agent?.session) throw new Error('图表文件需要在会话工作目录中保存')
  const { fs, sandboxPolicy, subprocess, workingDirectory } = ctx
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
    relativeOutputPath(paths, cwd, path)
    const target = await fs.resolve(path, { cwd, signal })
    if (!fs.contains(root, target) || paths.relative(path, fs.processPath(target)) !== '') {
      throw invalidPath('图表输出目录已改变或包含链接')
    }
    await fs.writeBytes(target, bytes, undefined, signal, writePolicy)
  }

  return { cwd, resolvePath, write }
}
