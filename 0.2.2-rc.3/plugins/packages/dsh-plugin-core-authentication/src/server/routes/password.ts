import { fields } from '../http/request.js'

import type { UserAuthentication } from '../services/authentication.js'

export async function changePassword(auth: UserAuthentication, token: string, body: Record<string, unknown>): Promise<void> {
  const values = fields(body, ['currentPassword', 'newPassword'])
  await auth.core.changePassword(token, { currentPassword: values.currentPassword!, newPassword: values.newPassword! })
  await auth.drainRevocations()
}
