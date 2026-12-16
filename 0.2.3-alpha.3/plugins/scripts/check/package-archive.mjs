import { lstat } from 'node:fs/promises'
import { root as pluginRoot } from './workspace-layout.mjs'

const deliveryRoot = new URL('../tgz/', pluginRoot)

async function archiveExists(archive) {
  try {
    await lstat(archive)
    return true
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return false
  }
}

async function findPublishedArchive(filename) {
  const published = []
  for (const directory of ['', 'base/']) {
    const archive = new URL(directory + filename, deliveryRoot)
    if (await archiveExists(archive)) published.push(archive)
  }
  if (published.length > 1) throw new Error(`Duplicate final plugin archive: ${filename}`)
  return published[0]
}

export async function resolvePackageArchive(filename, built) {
  const candidate = new URL('.cache/packages/' + filename, pluginRoot)
  if (built) return candidate
  return await findPublishedArchive(filename) ?? candidate
}
