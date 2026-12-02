import { lstat } from 'node:fs/promises'

const pluginRoot = new URL('../', import.meta.url)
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

export async function resolvePackageArchive(filename, legacyFilename) {
  const published = await findPublishedArchive(filename)
  if (published) return published
  const candidate = new URL('.cache/packages/' + filename, pluginRoot)
  // A fresh build takes precedence over a release under a previous package name.
  if (legacyFilename && !await archiveExists(candidate)) {
    return await findPublishedArchive(legacyFilename) ?? candidate
  }
  return candidate
}
