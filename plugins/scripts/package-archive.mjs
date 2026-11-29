import { lstat } from 'node:fs/promises'

const pluginRoot = new URL('../', import.meta.url)

export async function resolvePackageArchive(filename) {
  const published = []
  for (const directory of ['tgz/', 'tgz/base/']) {
    const archive = new URL(directory + filename, pluginRoot)
    try {
      await lstat(archive)
      published.push(archive)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  if (published.length > 1) throw new Error(`Duplicate final plugin archive: ${filename}`)
  return published[0] ?? new URL('.cache/packages/' + filename, pluginRoot)
}
