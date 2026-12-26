import { type Context } from '@deepseek-ai/cordis'
import type { ServerResponse } from 'node:http'
import { AuthCore } from '../services/account-store.js'
import { type AuthConfig } from '../config/runtime.js'
import { HttpError, fields, json } from '../http/request.js'

export async function register(active: Context, config: AuthConfig, core: AuthCore,
  response: ServerResponse, body: Record<string, unknown>) {
  if (!config.registrationEnabled) throw new HttpError('REGISTRATION_DISABLED', 403)
  const values = fields(body, ['username', 'password', 'displayName'])
  const approval = config.registrationApproval === 'auto' ? 'approved' : 'pending'
  const user = await core.register({ username: values.username!, password: values.password!, displayName: values.displayName! }, approval)
  try { await active.parallel('user-auth/registered', user) }
  catch { active.logger.warn('Registration event failed after account commit') }
  if (approval === 'pending') active.emit('user-auth/registration-pending')
  json(response, 201, { user, approval })
  return user
}
