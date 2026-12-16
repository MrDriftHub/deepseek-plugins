import { readdir } from 'node:fs/promises'

export const root = new URL('../../', import.meta.url)

// Only a directory containing just its namesake Markdown file is a placeholder.
export async function* workspacePackages(selected) {
  for (const entry of await readdir(new URL('packages/', root), { withFileTypes: true })) {
    if (!entry.isDirectory() || (selected?.size && !selected.has(entry.name))) continue
    const path = `packages/${entry.name}/`
    const files = await readdir(new URL(path, root), { withFileTypes: true })
    if (files.length === 1 && files[0].isFile() && files[0].name === `${entry.name}.md`) continue
    yield { name: entry.name, path }
  }
}
