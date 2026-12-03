import type { WorkspaceFileSearchRequest } from '@deepseek-ai/dsh-api-workspace-files'
import type { SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { attachmentInputDirectory } from './workspace-path-policy.js'

export type WorkspaceSearchExecutable = { readonly packaged: string; readonly remote: string } & (
  | { readonly kind: 'ripgrep' }
  | { readonly kind: 'directory-scan'; readonly inputs: WorkspaceFileSearchRequest; readonly maxEntries: number }
)

// Emit the same NUL-delimited file names and incomplete exit status as rg.
// A tree with applicable ignore policy is skipped if rg cannot apply it.
const directoryScan = `
const { constants, promises: fs } = require('node:fs')
const [workspace, raw] = process.argv.slice(1)
const policy = JSON.parse(raw)
const vcs = new Set(['.git', '.svn', '.hg', '.bzr', '.jj', '.sl'])
const ignoreMarkers = ['.git', '.gitignore', '.ignore', '.rgignore']
const reserved = '/' + ${JSON.stringify(attachmentInputDirectory)} + '/'
const excludedNames = new Set(policy.excludedPaths.filter(path => !path.includes('/')))
const excludedPaths = new Set(policy.excludedPaths.filter(path => path.includes('/')))
const fd = handle => '/proc/self/fd/' + handle.fd
const at = (handle, name) => fd(handle) + '/' + name
const openDirectory = path => fs.open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
const canSkip = error => ['EACCES', 'EPERM', 'ENOENT', 'ELOOP', 'ENOTDIR'].includes(error.code)
let admitted = 0
let visited = 0
let incomplete = false
const visitLimit = policy.maxEntries * 4 + 1024
async function ignored(directory) {
  if (!policy.respectGitignore) return false
  for (const marker of ignoreMarkers) {
    try {
      await fs.lstat(at(directory, marker))
      return true
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return false
}
async function visit(directory, relative, depth) {
  if (depth >= 128 || await fs.readlink(fd(directory)) !== workspace + (relative ? '/' + relative : '') || await ignored(directory)) {
    incomplete = true
    return
  }
  const cursor = await fs.opendir(fd(directory))
  for await (const entry of cursor) {
    if (admitted > policy.maxEntries || ++visited > visitLimit) {
      incomplete = true
      return
    }
    const name = entry.name
    const path = relative ? relative + '/' + name : name
    if (vcs.has(name) || (!policy.includeHidden && name.startsWith('.')) ||
        ('/' + path + '/').includes(reserved) || excludedNames.has(name) || excludedPaths.has(path)) continue
    if (entry.isDirectory()) {
      let child
      try {
        child = await openDirectory(at(directory, name))
        await visit(child, path, depth + 1)
      } catch (error) {
        if (!canSkip(error)) throw error
        incomplete = true
      } finally {
        await child?.close()
      }
    } else if (entry.isFile()) {
      await new Promise((resolve, reject) => {
        process.stdout.write(path + '\\0', error => error ? reject(error) : resolve())
      })
      admitted += 1
    }
  }
}
async function main() {
  const parts = workspace.slice(1).split('/')
  if (!workspace.startsWith('/') || parts.some(part => !part || part === '.' || part === '..')
      || ('/' + workspace + '/').includes(reserved)) throw Error('Invalid workspace')
  let directory = await openDirectory('/')
  try {
    for (const part of parts) {
      if (await ignored(directory)) {
        incomplete = true
        return
      }
      const next = await openDirectory(at(directory, part))
      await directory.close()
      directory = next
    }
    await visit(directory, '', 0)
  } finally {
    await directory.close()
  }
}
main().then(() => { if (incomplete) process.exitCode = 2 }, () => { process.exitCode = 3 })
`

export function workspaceSearchSpec(search: WorkspaceSearchExecutable, spec: SubprocessSpawnSpec): SubprocessSpawnSpec {
  if (search.kind === 'directory-scan') {
    return {
      ...spec, cwd: '/',
      argv: [search.remote, '-e', directoryScan, '--', spec.cwd, JSON.stringify({
        excludedPaths: search.inputs.excludedPaths, includeHidden: search.inputs.includeHidden,
        respectGitignore: search.inputs.respectGitignore, maxEntries: search.maxEntries,
      })],
      env: { ...spec.env, NODE_OPTIONS: undefined, NODE_PATH: undefined },
    }
  }
  return { ...spec, argv: [search.remote, ...spec.argv.slice(1),
    '--glob=!**/' + attachmentInputDirectory, '--glob=!**/' + attachmentInputDirectory + '/**'] }
}
