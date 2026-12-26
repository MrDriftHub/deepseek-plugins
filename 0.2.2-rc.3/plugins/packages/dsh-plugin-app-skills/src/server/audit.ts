import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { MARKET_PATH, PERSONAL_SKILLS_PATH } from '../contracts/market.js'
import type { InstallationRecord } from '../contracts/persistence.js'

interface AuditEvent {
  action: string
  actorId?: string
  targetId?: string
  targetName?: string
  requestData: Record<string, unknown>
  responseData?: unknown
  beforeData?: unknown
  afterData?: unknown
  error?: string
}

export type SkillAudit = AuditEvent & { req: IncomingMessage; res: ServerResponse; targetType: '技能' }

function submit(ctx: Context, event: object) {
  try {
    const service = ctx.get('monitoring.events') as { record(event: object): void | Promise<void> } | undefined
    if (!service) return false
    void service.record(event)?.catch(() => {})
    return true
  } catch { return false }
}

const writes = new Map([
  [MARKET_PATH + '/publish', 'skills.publish'], [MARKET_PATH + '/remove', 'skills.remove'],
  [MARKET_PATH + '/install', 'skills.install'], [PERSONAL_SKILLS_PATH + '/enable', 'skills.toggle'],
  [PERSONAL_SKILLS_PATH + '/uninstall', 'skills.uninstall'],
])

/** The monitor snapshots the descriptor on response finish/close. Never pass the upload body. */
export function startSkillAudit(ctx: Context, req: IncomingMessage, res: ServerResponse): SkillAudit | undefined {
  const path = req.url ?? ''
  let action: string | undefined
  if (req.method === 'POST') action = writes.get(path) ?? 'skills.request'
  else if (req.method === 'GET') {
    if (path === MARKET_PATH) action = 'skills.list'
    else if (path === PERSONAL_SKILLS_PATH) action = 'skills.personal.list'
    else if (path.startsWith(MARKET_PATH + '/preview/')) action = 'skills.preview'
    else if (path.startsWith(PERSONAL_SKILLS_PATH + '/preview/')) action = 'skills.personal.preview'
  }
  // Readiness polling and icon transfers have no separate business payload.
  if (!action) return
  const audit: SkillAudit = { req, res, action, targetType:'技能', requestData:{ method:req.method } }
  if (submit(ctx, audit)) return audit
}

export function receipt({id, skillId, name, scope, status, enabled, installedAt, contentDigest, invocation, files}: InstallationRecord) {
  return { id, skillId, name, scope, status, enabled, installedAt, contentDigest, invocation, fileCount:files?.length }
}

/** Log only a verified installation match, never the injected document or SSH path. */
export function skillUsed(ctx: Context, actorId: string, sessionId: string, row: InstallationRecord,
  source: 'tool' | 'explicit', invocation: string, toolToken?: symbol) {
  submit(ctx, {
    action:'skills.use', toolToken, actorId, actorType: source === 'tool' ? 'agent' : 'user', outcome:'success',
    targetType:'技能', targetId:row.skillId, targetName:row.name, source:source === 'tool' ? 'Tool' : 'RPC',
    details:{ sessionId, callId:source === 'tool' ? invocation : undefined, operation:source },
    requestData:{ name:row.name, invocation, source }, responseData:receipt(row),
  })
}
