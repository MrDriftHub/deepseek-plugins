import type { PromptAudit } from '../audit.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { RequestAuthority } from '../access/authorize.js'
import { HttpError } from '../http/error.js'
import { readChanges, writeJson } from '../http/protocol.js'
import type { SystemSettings } from '../system/settings.js'

export async function handleSystem(store: SystemSettings['ordinary'], authority: RequestAuthority,
  req: IncomingMessage, res: ServerResponse, audit?: PromptAudit) {
  if (req.method !== 'GET' && req.method !== 'PUT') throw new HttpError(405, 'method_not_allowed', '只支持 GET 或 PUT')
  const value = req.method === 'GET' ? store.get() : await store.save(await readChanges(req), authority.check, audit)
  authority.check()
  writeJson(res, 200, { ok: true, value })
}
