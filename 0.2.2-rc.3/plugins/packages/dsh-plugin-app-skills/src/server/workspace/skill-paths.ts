import { posix } from 'node:path'
import type { InstallationRecord } from '../../contracts/persistence.js'
import { MarketError } from '../../contracts/market.js'

export const activeDirectory = 'skills'
export const disabledDirectory = 'skill-marketplace-disabled'

export function validLinuxPath(path: string): boolean {
  return posix.isAbsolute(path) && path === posix.normalize(path) && !/[\\\x00-\x1f]/u.test(path)
}

export function relativeTo(home: string, path: string): string {
  if (!validLinuxPath(home) || !validLinuxPath(path)) throw new MarketError('INVALID_PROJECT')
  const relative = posix.relative(home, path)
  if (relative === '..' || relative.startsWith('../') || posix.isAbsolute(relative)) throw new MarketError('INVALID_PROJECT')
  return relative
}

export function relativeSkillDirectory(name: string, enabled: boolean, projectDirectory = ''): string {
  if (projectDirectory && (posix.isAbsolute(projectDirectory) || projectDirectory.split('/').some(part =>
    !part || part === '.' || part === '..' || /[\\\x00-\x1f]/u.test(part)))) throw new MarketError('INVALID_PROJECT')
  return posix.join(projectDirectory, '.dsh', enabled ? activeDirectory : disabledDirectory, name)
}

export function installedSkillDirectory(home: string, name: string, enabled: boolean): string {
  if (!validLinuxPath(home)) throw new MarketError('WORKSPACE_NOT_READY', 503)
  if (name.length > 128 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name)) throw new MarketError('INVALID_SKILL')
  return posix.join(home, relativeSkillDirectory(name, enabled))
}

/** Resolve an installation under its current account home and verify its managed location. */
export function receiptDirectory(home: string, row: InstallationRecord): string {
  const project = row.scope === 'project' ? row.directory : ''
  if (project === undefined || !validLinuxPath(home)) throw new MarketError('INVALID_PROJECT')
  const relative = relativeSkillDirectory(row.name, row.enabled, project)
  const expected = installedSkillDirectory(posix.join(home, project), row.name, row.enabled)
  if (relativeTo(home, expected) !== relative) throw new MarketError('INVALID_PROJECT')
  if (row.relativePath !== undefined && row.relativePath !== relative) throw new MarketError('INSTALLATION_CONFLICT', 409)
  return posix.join(home, row.relativePath ?? relative)
}
