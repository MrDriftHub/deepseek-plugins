import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type { RemoteAccessBinding, RemoteAccessCondition } from '@deepseek-ai/dsh-api-remote-access/types'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import * as roles from './access/roles.js'
import { accessCapabilities, watchCapabilities } from './access/services.js'
import { authentication } from './authentication.js'

export const name = 'native-account-access'
export const inject = ['userAuth', 'remoteAccess']

/** Use exact resource grants so native controllers and their feeds share one policy. */
export function apply(ctx: Context): void {
  // Native forms address published Config namespaces, never arbitrary config
  // keys or the underlying profile document. The official owner still checks
  // revisions, schema and which Config fields are live-editable.
  const writePublishedSettings: RemoteAccessCondition<'global'> = ({ args }) => {
    if (args === undefined) return { kind: 'allow' }
    const settings = ctx.get('settings') as { describe(options: { redactSecrets: true }): readonly { ns: unknown }[] } | undefined
    try {
      return typeof args.ns === 'string' && settings?.describe({ redactSecrets: true }).some(row => row.ns === args.ns)
        ? { kind: 'allow' } : { kind: 'deny', reason: 'unknown-settings-namespace' }
    } catch { return { kind: 'deny', reason: 'settings-unavailable' } }
  }
  ctx.effect(() => ctx.remoteAccess.registerPolicy('dshAccount', {
    bindings(principal): readonly RemoteAccessBinding[] {
      const identity = authentication(ctx)?.authorizeSession(principal.sessionId, 'system.self.access')
      if (identity?.user.id !== principal.accountId) return []
      const { user: { id: accountId }, authorization } = identity
      const scope = accessCapabilities(ctx)
      // Evaluate the caller only after authenticating the current session. A role never creates ownership.
      const authorizer = ctx.get('access.authorize') as { canAccount(id: string, key: string): boolean } | undefined
      const can = (key: string) => authorizer?.canAccount(accountId, key) === true
      const workspaceChanges = scope.writeWorkspace
      const create = scope.createSession
      const chat = scope.ordinary
      const terminal = scope.terminal
      const files = scope.files
      const upload = scope.upload
      const sessionChanges = {
        ...roles.ownWorkspaceSessionChanges,
        actions: roles.ownWorkspaceSessionChanges.actions.filter(action =>
          action === 'workspace/archiveSession' ? can('archive.view') && can('archive.view.unarchived')
            : action === 'workspace/unarchiveSession' ? can('archive.view') && can('archive.view.archived') : true),
      }
      const bindings: RemoteAccessBinding[] = []
      const global = { kind: 'global' } as const
      bindings.push({ role: roles.accountPermissionCatalog, resource: global })
      if (authorization.role === 'admin' && authorization.capabilities.includes('platform.settings.read')) {
        bindings.push({ role: roles.platformSettingsRead, resource: global })
      }
      if (authorization.role === 'admin' && authorization.capabilities.includes('platform.settings.write')) {
        bindings.push({ role: roles.platformSettingsWrite, resource: global, condition: writePublishedSettings })
      }
      if (scope.workspaces) {
        bindings.push({ role: roles.workspaceFeed, resource: global })
        if (workspaceChanges) bindings.push({ role: roles.workspaceEntry, resource: global })
        if (workspaceChanges && scope.picker) bindings.push({ role: roles.accountDirectoryPicker, resource: global })
        for (const id of scope.workspaces.workspaceIds(accountId)) {
          const resource = { kind: 'workspace' as const, id: id as WorkspaceId }
          bindings.push({ role: roles.ownedWorkspace, resource })
          if (workspaceChanges) bindings.push({ role: roles.ownedWorkspaceChanges, resource })
          if (create) bindings.push({ role: roles.workspaceSessionCreation, resource })
        }
      }

      const { sessions } = scope
      if (!sessions) return bindings
      bindings.push({ role: roles.sessionFeed, resource: global })
      if (scope.createSession) bindings.push({ role: roles.accountModelCatalog, resource: global })
      if (scope.approvals) bindings.push({ role: roles.accountApprovalFeed, resource: global })
      if (scope.schedule) bindings.push({ role: roles.accountSchedule, resource: global })
      if (chat) {
        bindings.push({ role: roles.ordinarySessionCreation, resource: global, condition: roles.createWithoutWorkspace })
      }
      if (scope.presets) bindings.push({ role: roles.accountAgentPresetCatalog, resource: global })
      if (files && scope.office) bindings.push({ role: roles.accountOfficeGeneration, resource: global })
      if (typeof sessions.subagentHistory === 'function') {
        for (const [child, parent] of sessions.subagentHistory(accountId)) {
          bindings.push({ role: roles.subagentHistory, resource: { kind: 'session', id: child as SessionId },
            condition: roles.directChildOf(parent) })
        }
      }
      for (const id of sessions.sessionIds(accountId)) {
        const resource = { kind: 'session' as const, id: id as SessionId }
        bindings.push({ role: roles.ownedSession, resource },
          { role: roles.accountSessionFollow, resource, condition: roles.followOwnSession })
        if (scope.workspaces) bindings.push({ role: roles.ownedSessionWorkspace, resource })
        if (scope.writeWorkspace) bindings.push({ role: sessionChanges, resource })
        if (files) bindings.push({ role: roles.accountWorkspaceFiles, resource })
        if (files && scope.office) bindings.push({ role: roles.accountOfficePreview, resource })
        if (!scope.createSession) continue
        const isOrdinary = sessions.isOrdinarySession?.(accountId, id)
        if (isOrdinary && !chat) continue
        const commands = (isOrdinary ? chat : create) ? roles.accountSessionCommands : {
          ...roles.accountSessionCommands,
          actions: roles.accountSessionCommands.actions.filter(action => action !== 'session/create'),
        }
        bindings.push({ role: commands, resource },
          { role: roles.ownSessionSlashCommands, resource, condition: isOrdinary ? roles.executeOrdinarySlashCommand : roles.executeOwnSlashCommand })
        if (scope.presets) bindings.push({ role: roles.ownSessionAgentPreset, resource, condition: roles.selectOwnAgentPreset })
        if (scope.attachments) bindings.push({ role: roles.accountSessionAttachment, resource })
        if (upload) bindings.push({ role: roles.accountSessionFileUpload, resource, condition: roles.scopedBinaryUploadOnly })
        if (terminal && !isOrdinary) bindings.push({ role: roles.accountSessionTerminal, resource })
      }
      return bindings
    },
  }))
  watchCapabilities(ctx)
}
