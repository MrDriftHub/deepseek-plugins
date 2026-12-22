import type { RelatedWrite } from '../slots/persistence.js'
import type { Context } from '@deepseek-ai/cordis'
import { AuthError, type AuthCore } from './account-store.js'

const actions = { approve: '通过审核', cancel: '注销账号', reset: '重置密码', disable: '停用账号', enable: '恢复账号' }
export const accountPermissions = {
  id: 'accounts', label: '用户管理', children: [
    { id: 'view', label: '用户管理', type: 'page' },
    { id: 'members', label: '成员', type: 'page' },
    { id: 'manage', label: '部署账号管理', type: 'page', deploymentOnly: true },
  ],
}

interface AccountCommand {
  session: string
  id: string
  version: number
  operation: keyof typeof actions
  guard(): void
  related?: RelatedWrite
}

export function accountCommands(ctx: Context, core: AuthCore, readPassword: () => Promise<string>) {
  function consume(ticket: object, kind: string) {
    const service = ctx.get('access.tickets') as { consume(token: object, kind: string): unknown } | undefined
    if (!service) throw new AuthError('FORBIDDEN', 403)
    return service.consume(ticket, kind)
  }
  const run = (method: string, expected: AccountCommand['operation']) => async (ticket: object): Promise<void> => {
    const { session, id, operation, version, guard, related } = consume(ticket, 'account.' + method) as AccountCommand
    if (operation !== expected) throw new AuthError('FORBIDDEN', 403)
    guard()
    if (operation === 'cancel') return core.deleteManagedAccount(session, id, version, guard, related)
    if (operation === 'reset') await core.resetManagedAccount(session, id, version, readPassword, guard, related)
    else await core.manageAccount(session, id, operation, version, undefined, guard, related)
  }
  const snapshot = (ticket: object) => {
    consume(ticket, 'account.read')
    return core.directoryAccounts()
  }
  return Object.freeze({
    snapshot, list: snapshot,
    get(ticket: object) {
      const { id } = consume(ticket, 'account.get') as { id: string }
      return core.directoryAccounts().find(row => row.id === id)
    },
    approve: run('approve', 'approve'), enable: run('enable', 'enable'), disable: run('disable', 'disable'),
    resetPassword: run('resetPassword', 'reset'), delete: run('delete', 'cancel'),
  })
}
