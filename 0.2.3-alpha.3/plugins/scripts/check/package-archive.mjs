import { lstat } from 'node:fs/promises'
import { root as pluginRoot } from './workspace-layout.mjs'

const deliveryRoot = new URL('../docker/plugins/', pluginRoot)

async function archiveExists(archive) {
  try {
    await lstat(archive)
    return true
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return false
  }
}

export async function resolvePackageArchive(filename, built) {
  const candidate = new URL('.cache/packages/' + filename, pluginRoot)
  if (built) return candidate
  const archive = new URL(filename, deliveryRoot)
  return await archiveExists(archive) ? archive : candidate
}
