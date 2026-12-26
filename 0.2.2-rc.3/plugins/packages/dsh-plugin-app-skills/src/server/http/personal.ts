import type { SkillAudit } from '../audit.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { MarketSession } from '../access/authorize-request.js'
import type { SkillActions } from '../services/skill-actions.js'
import type { MarketStorage } from '../storage/repository.js'
import { body, json, marketCommandLimit } from './transport.js'
import { PERSONAL_SKILLS_PATH, MarketError, skillId, type PersonalSkillListing } from '../../contracts/market.js'

function personalMutation(path: string, input: Record<string, unknown>): { id: string; action: 'enable' | 'disable' | 'uninstall' } {
  const { id, enabled } = input
  if (!skillId(id)) throw new MarketError('NOT_FOUND', 404)
  if (path.endsWith('/uninstall') && Object.keys(input).length === 1) return { id, action: 'uninstall' }
  if (path.endsWith('/enable') && Object.keys(input).length === 2 && typeof enabled === 'boolean') {
    return { id, action: enabled ? 'enable' : 'disable' }
  }
  throw new MarketError('INVALID_REQUEST')
}

export async function handlePersonal(
  request: IncomingMessage, response: ServerResponse, session: MarketSession, storage: MarketStorage, actions: SkillActions,
  audit?: SkillAudit,
): Promise<void> {
  const path = request.url ?? ''
  const { accountId, access, checkPermission } = session
  if (request.method === 'GET' && path === PERSONAL_SKILLS_PATH) {
    if (!access.canBrowse) throw new MarketError('FORBIDDEN', 403)
    const items = await (await storage.store()).listPersonal(accountId)
    await session.verifySession()
    json(response, 200, { items } satisfies PersonalSkillListing, audit)
  } else if (request.method === 'GET' && path.startsWith(PERSONAL_SKILLS_PATH + '/preview/')) {
    if (!access.canBrowse) throw new MarketError('FORBIDDEN', 403)
    const id = path.slice((PERSONAL_SKILLS_PATH + '/preview/').length)
    if (!skillId(id)) throw new MarketError('NOT_FOUND', 404)
    if (audit) audit.requestData.id = audit.targetId = id
    const markdown = await actions.previewPersonal(session, id)
    checkPermission()
    json(response, 200, { markdown }, audit)
  } else if (request.method === 'POST' && (path === PERSONAL_SKILLS_PATH + '/enable' || path === PERSONAL_SKILLS_PATH + '/uninstall')) {
    if (!access.canBrowse) throw new MarketError('FORBIDDEN', 403)
    const { id, action } = personalMutation(path, await body(request, marketCommandLimit))
    if (audit) {
      audit.action = 'skills.' + action
      audit.targetId = id
      audit.requestData = { id, enabled: action === 'uninstall' ? undefined : action === 'enable' }
    }
    await actions.changePersonal(session, id, action, audit)
    checkPermission()
    json(response, 200, { ok: true }, audit)
  } else throw new MarketError('NOT_FOUND', 404)
}
