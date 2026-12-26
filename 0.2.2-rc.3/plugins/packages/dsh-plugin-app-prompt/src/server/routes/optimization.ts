import type { PromptAudit } from '../audit.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { RequestAuthority } from '../access/authorize.js'
import { HttpError } from '../http/error.js'
import { readChanges, writeJson } from '../http/protocol.js'
import type { OptimizationSettings } from '../optimization/settings.js'
import { DEFAULT_SYSTEM_PROMPT } from '../optimization/rewrite.js'
import { defaultSuggestPrompt } from '../optimization/suggest.js'

export async function handleOptimization(store: OptimizationSettings, authority: RequestAuthority,
  req: IncomingMessage, res: ServerResponse, audit?: PromptAudit) {
  if (req.method !== 'GET' && req.method !== 'POST') throw new HttpError(405, 'method_not_allowed', '只支持 GET 或 POST')
  const value = req.method === 'GET' ? store.get() : await store.save(await readChanges(req), authority.check, audit)
  authority.check()
  writeJson(res, 200, { ok: true, value, defaultSystemPrompt: DEFAULT_SYSTEM_PROMPT, defaultSuggestPrompt: defaultSuggestPrompt('{maxChars}') })
}
