import { blobDescriptor } from '../storage/bindings.js'
import type { SkillAudit } from '../audit.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { MarketSession } from '../access/authorize-request.js'
import type { SkillActions } from '../services/skill-actions.js'
import type { MarketStorage } from '../storage/repository.js'
import { body, json, marketCommandLimit } from './transport.js'
import { MARKET_PATH, MARKET_READINESS_PATH, MarketError, skillId, type MarketAccess } from '../../contracts/market.js'
import { readSkillMarkdown } from '../packages/archive.js'
import { parseUpload } from '../packages/release.js'

function personalInstallId(input: Record<string, unknown>): string {
  const { skillId: id, scope } = input
  if (!skillId(id)) throw new MarketError('INVALID_SKILL')
  if (scope !== 'personal' || Object.keys(input).some(key => key !== 'skillId' && key !== 'scope')) throw new MarketError('INVALID_PROJECT')
  return id
}

export async function handleMarketplace(
  request: IncomingMessage, response: ServerResponse, session: MarketSession, storage: MarketStorage, actions: SkillActions,
  audit?: SkillAudit,
): Promise<void> {
  const path = request.url ?? ''
  const { accountId, access, checkPermission, publicationActor, verifySession, verifyPublisher } = session
  if (request.method === 'GET' && path === MARKET_PATH) {
    if (!access.canBrowse) throw new MarketError('FORBIDDEN', 403)
    const items = await (await storage.store()).list(await publicationActor())
    const projection: MarketAccess = { ready: true, canBrowse: access.canBrowse, canInstall: access.canInstall, canPublish: access.canPublish }
    checkPermission()
    json(response, 200, { items, access: projection }, audit)
  } else if (request.method === 'GET' && path === MARKET_READINESS_PATH) {
    // Verify the same catalogue read as the storefront without returning its content.
    await (await storage.store()).list()
    checkPermission()
    json(response, 200, { ready: true })
  } else if (request.method === 'GET' && path.startsWith(MARKET_PATH + '/preview/')) {
    if (!access.canBrowse) throw new MarketError('FORBIDDEN', 403)
    const id = path.slice(MARKET_PATH.length + '/preview/'.length)
    if (!skillId(id)) throw new MarketError('NOT_FOUND', 404)
    if (audit) audit.requestData.id = audit.targetId = id
    const archive = await (await storage.store()).readPublishedArchive(id)
    if (!archive) throw new MarketError('NOT_FOUND', 404)
    await verifySession()
    json(response, 200, { markdown: readSkillMarkdown(archive) }, audit)
  } else if (request.method === 'GET' && path.startsWith(MARKET_PATH + '/icon/')) {
    const id = path.slice(MARKET_PATH.length + '/icon/'.length)
    if (!skillId(id)) throw new MarketError('NOT_FOUND', 404)
    if (!access.canBrowse) throw new MarketError('FORBIDDEN', 403)
    const icon = await (await storage.store()).readIcon(id, accountId)
    if (!icon) throw new MarketError('NOT_FOUND', 404)
    await verifySession()
    response.writeHead(200, { 'content-type': icon.type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' })
    response.end(icon.bytes)
  } else if (request.method === 'POST' && path === MARKET_PATH + '/publish') {
    if (!access.canPublish) throw new MarketError('FORBIDDEN', 403)
    const upload = await body(request)
    await verifyPublisher()
    const skill = parseUpload(upload, accountId)
    if (audit) {
      audit.targetName = skill.name
      audit.requestData = { filename:skill.filename, name:skill.name, description:skill.description,
        archive:blobDescriptor(skill.zip), icon:skill.icon && { type:skill.icon.type, ...blobDescriptor(skill.icon.bytes) } }
    }
    const published = await (await storage.store()).publish(skill)
    if (audit) { audit.targetId = published.id; audit.afterData = published }
    json(response, 201, published, audit)
  } else if (request.method === 'POST' && path === MARKET_PATH + '/remove') {
    if (!access.canPublish) throw new MarketError('FORBIDDEN', 403)
    const input = await body(request, marketCommandLimit)
    const { id } = input
    if (!skillId(id) || Object.keys(input).length !== 1) throw new MarketError('INVALID_REQUEST')
    if (audit) audit.requestData.id = audit.targetId = id
    await actions.removePublication(session, id)
    if (audit) audit.afterData = { id, published:false }
    checkPermission()
    json(response, 200, { ok: true }, audit)
  } else if (request.method === 'POST' && path === MARKET_PATH + '/install') {
    if (!access.canBrowse) throw new MarketError('FORBIDDEN', 403)
    if (!access.canInstall) throw new MarketError('WORKSPACE_NOT_READY', 503)
    const id = personalInstallId(await body(request, marketCommandLimit))
    if (audit) {
      audit.targetId = id
      audit.requestData = { skillId:id, scope:'personal' }
    }
    await actions.install(session, id, audit)
    checkPermission()
    json(response, 200, { ok: true }, audit)
  } else throw new MarketError('NOT_FOUND', 404)
}
