import { MarketError, skillId } from './contract.js'
import { unpackSkill } from './archive.js'
import { parseSkillDocument } from './skill-document.js'

export function personalInstallId(input: Record<string, unknown>): string {
  const { skillId: id, scope } = input
  if (!skillId(id)) throw new MarketError('INVALID_SKILL')
  if (scope !== 'personal' || Object.keys(input).some(key => key !== 'skillId' && key !== 'scope')) throw new MarketError('INVALID_PROJECT')
  return id
}

export function unpackInstallArchive(archive: Uint8Array) {
  const bundle = unpackSkill(archive)
  let parsed
  try { parsed = parseSkillDocument(bundle.document) }
  catch { throw new MarketError('INVALID_SKILL') }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(parsed.name) || parsed.name.length > 128) throw new MarketError('INVALID_SKILL')
  return { files: bundle.files, skill: parsed }
}


