import { object, skillId, type PersonalSkill, type PersonalSkillListing } from '../../contracts/market.ts'
import { isCount, request, RequestError } from './request.ts'

function isPersonalSkill(value: unknown): value is PersonalSkill {
  return object(value) && skillId(value.id) && skillId(value.skillId) && typeof value.name === 'string'
    && typeof value.description === 'string' && typeof value.hasIcon === 'boolean'
    && typeof value.enabled === 'boolean' && isCount(value.uses)
    && (value.fileCount === undefined || isCount(value.fileCount))
    && (value.bytes === undefined || isCount(value.bytes))
    && (value.installedAt === undefined || isCount(value.installedAt))
}

export async function fetchPersonalSkills(signal: AbortSignal): Promise<PersonalSkillListing> {
  const value = await request('/personal', signal)
  if (!object(value) || !Array.isArray(value.items) || !value.items.every(isPersonalSkill)) throw new RequestError(502)
  return { items: value.items }
}

export async function fetchPersonalPreview(id: string, signal: AbortSignal): Promise<string> {
  const value = await request(`/personal/preview/${encodeURIComponent(id)}`, signal)
  if (!object(value) || typeof value.markdown !== 'string') throw new RequestError(502)
  return value.markdown
}

export async function setPersonalSkillEnabled(id: string, enabled: boolean, signal: AbortSignal): Promise<void> {
  const value = await request('/personal/enable', signal, { id, enabled })
  if (!object(value) || value.ok !== true) throw new RequestError(502)
}

export async function uninstallPersonalSkill(id: string, signal: AbortSignal): Promise<void> {
  const value = await request('/personal/uninstall', signal, { id })
  if (!object(value) || value.ok !== true) throw new RequestError(502)
}
