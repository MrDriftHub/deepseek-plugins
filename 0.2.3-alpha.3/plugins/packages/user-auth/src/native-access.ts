import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type { RemoteAccessBinding, RemoteAccessCondition, RemoteAccessRole } from '@deepseek-ai/dsh-api-remote-access/types'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { accountEventsEndpoint } from './account-interactions.js'
import type {} from './index.js'

/** Server-only projection published by the central workspace provider. */
interface WorkspaceOwnershipV1 {
  readonly version: 1
  readonly accountScopedWrites?: boolean
  workspaceIds(accountId: string): readonly string[]
}

interface SessionOwnershipV1 {
  readonly version: 1
  readonly accountScopedCreates: boolean
  sessionIds(accountId: string): readonly string[]
  subagentHistory?(accountId: string): Iterable<readonly [string, string]>
  isOrdinarySession?(accountId: string, sessionId: string): boolean
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    'platform/workspace-ownership-changed'(): void
    'platform/session-ownership-changed'(): void
  }
}

const workspaceOwnership = 'platform.workspaceOwnership.v1'
const workspaceExecution = 'platform.workspaceExecution.v1'
const sessionOwnership = 'platform.sessionOwnership.v1'
const ordinaryChat = 'platform.ordinaryChat.v1'
const attachmentAuthority = 'platform.attachmentScope.v1'
const scheduleAvailability = 'platform.scheduleAvailability.v1'
const directoryPickerAvailability = 'platform.directoryPickerAvailability.v1'
const workspaceFileAvailability = 'platform.workspaceFileAvailability.v1'
const agentPresetsAvailability = 'platform.agent-presets.v1'
const officePreviewAvailability = 'platform.officePreviewAvailability.v1'
const accountLists: RemoteAccessRole<'global'> = {
  name: 'account-lists',
  resource: 'global',
  actions: ['workspace/follow', 'session/list', 'session/control', accountEventsEndpoint],
}
const accountApprovalFeed: RemoteAccessRole<'global'> = {
  name: 'account-approval-feed', resource: 'global', actions: ['accountApprovals/watch'],
}
const workspaceEntry: RemoteAccessRole<'global'> = {
  name: 'account-scoped-workspace-entry',
  resource: 'global',
  actions: ['workspace/create', 'workspace/initializeDefault'],
}
const accountDirectoryPicker: RemoteAccessRole<'global'> = {
  name: 'account-directory-picker',
  resource: 'global',
  actions: ['directoryPicker/list', 'directoryPicker/createDirectory'],
}
const ownedWorkspace: RemoteAccessRole<'workspace'> = {
  name: 'owned-workspace-feed',
  resource: 'workspace',
  actions: ['workspace/follow'],
}
const ownedWorkspaceChanges: RemoteAccessRole<'workspace'> = {
  name: 'owned-workspace-changes', resource: 'workspace', actions: [
    'workspace/rename', 'workspace/delete', 'workspace/insertBefore', 'workspace/insertSessionBefore',
  ],
}
const ownWorkspaceSessionChanges: RemoteAccessRole<'session'> = {
  name: 'own-workspace-session-changes', resource: 'session', actions: [
    'workspace/insertSessionBefore', 'workspace/archiveSession', 'workspace/unarchiveSession',
    'workspace/pinSession', 'workspace/unpinSession',
  ],
}
const workspaceSessionCreation: RemoteAccessRole<'workspace'> = {
  name: 'workspace-session-creation', resource: 'workspace', actions: ['session/create'],
}
// Only an unaddressed native create may use the global binding. Explicit
// directories and session identifiers must still pass their own resource checks.
const ordinarySessionCreation: RemoteAccessRole<'global'> = {
  name: 'account-ordinary-session-create', resource: 'global', actions: ['session/create'],
}
const createWithoutWorkspace: RemoteAccessCondition<'global'> = ({ args }) => {
  if (args === undefined) return { kind: 'allow' }
  const request = args.request as { workspaceId?: unknown; cwd?: unknown; sessionId?: unknown } | undefined
  return request && request.workspaceId === undefined && request.cwd === undefined && request.sessionId === undefined
    ? { kind: 'allow' } : { kind: 'deny', reason: 'ordinary-session-only' }
}
const ownedSession: RemoteAccessRole<'session'> = {
  name: 'owned-session', resource: 'session', actions: [
    'workspace/follow', 'session/list', 'session/control', 'session/events', 'session/page', 'session/observeEvent',
    'session/projections', 'session/observeProjections', 'commands/list', 'skills/list',
    'userQuestions/attachWait', 'userQuestions/answer',
    'goals/get', 'goals/create', 'goals/edit', 'goals/pause', 'goals/resume', 'goals/complete', 'goals/clear',
    'messageFeedback/list', 'messageFeedback/put', 'messageFeedback/delete', 'sessionFeedback/record',
    'agentTeams/setEnabled',
    'event:api-session/activity', 'event:api-session/added', 'event:api-session/error',
    'event:api-session/removed', 'event:api-session/status',
  ],
}
const accountPermissionCatalog: RemoteAccessRole<'global'> = {
  name: 'account-permission-catalog', resource: 'global', actions: [
    'permissionPresets/catalog', 'event:permission-presets/catalog-changed', 'event:commands/change',
    'event:plugin-manager/changed',
  ],
}
const ownSessionSlashCommands: RemoteAccessRole<'session'> = {
  name: 'own-session-slash-commands', resource: 'session', actions: ['commands/execute'],
}
const accountSessionCommands: RemoteAccessRole<'session'> = {
  name: 'account-session-commands', resource: 'session', actions: [
    'session/create', 'session/rename', 'session/cancel', 'session/selectModel', 'session/prompt', 'session/updateQueue',
  ],
}
const accountModelCatalog: RemoteAccessRole<'global'> = {
  name: 'account-model-catalog', resource: 'global', actions: [
    'session/modelCatalog', 'event:llm/adapters-updated', 'event:llm/models-updated',
  ],
}
const accountAgentPresetCatalog: RemoteAccessRole<'global'> = {
  name: 'account-agent-preset-catalog', resource: 'global', actions: ['agentPresets/list'],
}
const ownSessionAgentPreset: RemoteAccessRole<'session'> = {
  name: 'own-session-agent-preset', resource: 'session', actions: ['agentPresets/select'],
}
const platformPluginInventory: RemoteAccessRole<'global'> = {
  name: 'platform-plugin-inventory', resource: 'global', actions: ['pluginInventory/list'],
}
const platformSettingsRead: RemoteAccessRole<'global'> = {
  name: 'platform-settings-read', resource: 'global', actions: [
    'settings/describe', 'web/listProviders', 'event:settings/document-updated', 'event:web/providers-changed',
  ],
}
const platformSettingsWrite: RemoteAccessRole<'global'> = {
  name: 'platform-settings-write', resource: 'global', actions: [
    'settings/update', 'settings/replace', 'settings/mutate',
  ],
}
const accountTrajectory: RemoteAccessRole<'session'> = {
  name: 'account-trajectory', resource: 'session', actions: ['toolResults/watch'],
}
const trajectoryEntry: RemoteAccessRole<'global'> = {
  name: 'trajectory-entry', resource: 'global', actions: ['toolResults/availability'],
}
const accountSchedule: RemoteAccessRole<'global'> = {
  name: 'account-schedule', resource: 'global', actions: [
    'schedule/catalog', 'schedule/list', 'schedule/view', 'schedule/history', 'schedule/create', 'schedule/edit',
    'schedule/run', 'schedule/deleteInactive', 'schedule/deliveryLimits', 'event:schedule/changed',
  ],
}
const accountSessionFollow: RemoteAccessRole<'session'> = {
  name: 'account-session-follow', resource: 'session', actions: ['session/follow'],
}
// A child does not inherit the root's commands, file access, terminal or workspace membership.
const subagentHistory: RemoteAccessRole<'session'> = {
  name: 'account-subagent-history', resource: 'session',
  actions: ['session/follow', 'session/page', 'session/events', 'session/projections'],
}

function directChildOf(parentSessionId: string): RemoteAccessCondition<'session'> {
  return ({ action, resource, args }) => {
    if (args === undefined) return { kind: 'allow' }
    const request = args.request as { sessionId?: unknown; address?: {
      kind?: unknown; parentSessionId?: unknown; childSessionId?: unknown
    } } | undefined
    const address = request?.address
    const matches = action === 'session/projections'
      ? request?.sessionId === resource.id
      : address?.kind === 'subagent' && address.childSessionId === resource.id && address.parentSessionId === parentSessionId
    return matches ? { kind: 'allow' } : { kind: 'deny', reason: 'unsupported-session-address' }
  }
}
const accountSessionAttachment: RemoteAccessRole<'session'> = {
  name: 'account-session-attachment', resource: 'session', actions: ['session/attachment'],
}
const accountWorkspaceFiles: RemoteAccessRole<'session'> = {
  name: 'account-workspace-files', resource: 'session', actions: [
    'workspaceFiles/read', 'workspaceFiles/readBytes', 'workspaceFiles/stat',
    'workspaceFiles/list', 'workspaceFiles/search', 'workspaceFiles/changes',
  ],
}
const accountOfficeGeneration: RemoteAccessRole<'global'> = {
  name: 'account-office-generation', resource: 'global', actions: ['officeKit/generation'],
}
const accountOfficePreview: RemoteAccessRole<'session'> = {
  name: 'account-office-preview', resource: 'session', actions: ['officeKit/render'],
}
const accountSessionFileUpload: RemoteAccessRole<'session'> = {
  name: 'account-session-file-upload', resource: 'session', actions: ['fileUploads/upload'],
}
const accountSessionTerminal: RemoteAccessRole<'session'> = {
  name: 'account-session-terminal', resource: 'session', actions: [
    'terminal/environment', 'terminal/shells', 'terminal/list', 'terminal/create', 'terminal/watch',
    'terminal/retain', 'terminal/attach', 'terminal/rename', 'terminal/close',
  ],
}

const followOwnSession: RemoteAccessCondition<'session'> = ({ args, resource }) => {
  if (args === undefined) return { kind: 'allow' }
  const request = args.request as { address?: { kind?: string; sessionId?: string } } | undefined
  return request?.address?.kind === 'session' && request.address.sessionId === resource.id
    ? { kind: 'allow' }
    : { kind: 'deny', reason: 'unsupported-session-address' }
}

// Client aliases are submitted under the registered name. These handlers
// operate on the Agent already authorized by the session resource.
const slashCommandPolicy = (allowed: ReadonlySet<string>): RemoteAccessCondition<'session'> => ({ args }) => {
  if (args === undefined) return { kind: 'allow' }
  const { line, submittedAttachments } = args
  if (typeof line === 'string' && Array.isArray(submittedAttachments) && submittedAttachments.length === 0) {
    const command = /^\/([a-z][a-z0-9_-]*)(?=$|[\t\n\r ])/u.exec(line)?.[1]
    if (command !== undefined && allowed.has(command)) return { kind: 'allow' }
  }
  return { kind: 'deny', reason: 'unsupported-account-command' }
}

const executeOrdinarySlashCommand = slashCommandPolicy(new Set(['compact', 'feedback']))
const executeOwnSlashCommand = slashCommandPolicy(new Set(['compact', 'feedback', 'goal', 'permission', 'plan']))

const selectOwnAgentPreset: RemoteAccessCondition<'session'> = ({ args, resource }) => {
  if (args === undefined) return { kind: 'allow' }
  return args.agentId === resource.id && typeof args.agentPreset === 'string'
    && args.agentPreset.trim() !== '' && args.agentPreset !== 'cordis'
    ? { kind: 'allow' }
    : { kind: 'deny', reason: 'unsupported-agent-preset-selection' }
}

// The stock composer uses this action to show file intake. Its browser worker
// sends raw bytes through the separately authenticated attachment route. The
// stock encoded RPC does not establish the account's attachment scope.
const scopedBinaryUploadOnly: RemoteAccessCondition<'session'> = ({ args }) => args === undefined
  ? { kind: 'allow' }
  : { kind: 'deny', reason: 'binary-upload-required' }

export const name = 'native-account-access'
export const inject = ['userAuth', 'remoteAccess', workspaceOwnership]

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
      const identity = ctx.userAuth.authorizeSession(principal.sessionId, 'system.self.access')
      if (identity?.user.id !== principal.accountId) return []
      const ownership = ctx.get(workspaceOwnership) as WorkspaceOwnershipV1 | undefined
      if (ownership?.version !== 1 || typeof ownership.workspaceIds !== 'function') return []
      const workspaces = ownership.workspaceIds(identity.user.id)
      // The published SessionController filters list rows and control frames per session.
      const bindings: RemoteAccessBinding[] = [
        { role: accountLists, resource: { kind: 'global' } },
        { role: accountPermissionCatalog, resource: { kind: 'global' } },
      ]
      if (ctx.get('accountApprovals') !== undefined) bindings.push({ role: accountApprovalFeed, resource: { kind: 'global' } })
      const scheduler = ctx.get(scheduleAvailability) as { version?: number } | undefined
      if (scheduler?.version === 1 && identity.authorization.capabilities.includes('feature.automation')) {
        bindings.push({ role: accountSchedule, resource: { kind: 'global' } })
      }
      if (identity.authorization.role === 'admin' && identity.authorization.capabilities.includes('platform.settings.read')) {
        bindings.push({ role: platformPluginInventory, resource: { kind: 'global' } },
          { role: platformSettingsRead, resource: { kind: 'global' } })
      }
      if (identity.authorization.role === 'admin' && identity.authorization.capabilities.includes('platform.settings.write')) {
        bindings.push({ role: platformSettingsWrite, resource: { kind: 'global' }, condition: writePublishedSettings })
      }
      // Permit writes only while the account-aware Workspace controller owns the published projection.
      const scopedWorkspaceWrites = ownership.accountScopedWrites === true
      if (scopedWorkspaceWrites) bindings.push({ role: workspaceEntry, resource: { kind: 'global' } })
      const directoryPicker = ctx.get(directoryPickerAvailability) as { version?: number } | undefined
      if (scopedWorkspaceWrites && directoryPicker?.version === 1) {
        bindings.push({ role: accountDirectoryPicker, resource: { kind: 'global' } })
      }
      const sessions = ctx.get(sessionOwnership) as SessionOwnershipV1 | undefined
      const sessionIds = sessions?.version === 1 && typeof sessions.sessionIds === 'function'
        ? sessions.sessionIds(identity.user.id)
        : []
      const scopedCreate = sessions?.version === 1 && sessions.accountScopedCreates === true
      if (scopedCreate) bindings.push({ role: accountModelCatalog, resource: { kind: 'global' } })
      const ordinary = ctx.get(ordinaryChat) as { version?: number } | undefined
      if (scopedCreate && typeof sessions.isOrdinarySession === 'function' && ordinary?.version === 1) {
        bindings.push({ role: ordinarySessionCreation, resource: { kind: 'global' }, condition: createWithoutWorkspace })
      }
      const agentPresets = (ctx.get(agentPresetsAvailability) as { version?: number } | undefined)?.version === 1
      if (agentPresets) bindings.push({ role: accountAgentPresetCatalog, resource: { kind: 'global' } })
      // Availability only mounts the page. Live results require an owned session below.
      const trajectoryAllowed = identity.authorization.capabilities.includes('feature.trajectory')
      if (trajectoryAllowed) bindings.push({ role: trajectoryEntry, resource: { kind: 'global' } })
      const attachmentScope = ctx.get(attachmentAuthority) as { version?: number; withPeer?: unknown } | undefined
      const attachments = ctx.get('attachments') as { accountScopedAttachments?: number } | undefined
      const scopedAttachments = scopedCreate && attachmentScope?.version === 1 && typeof attachmentScope.withPeer === 'function'
        && attachments?.accountScopedAttachments === 1
      const fileUploads = ctx.get('fileUploads') as { uploadStream?: unknown; uploadImageStream?: unknown } | undefined
      const scopedFileUpload = scopedAttachments && typeof fileUploads?.uploadStream === 'function'
        && typeof fileUploads.uploadImageStream === 'function'
      const scopedFiles = (ctx.get(workspaceFileAvailability) as { version?: number } | undefined)?.version === 1
      const scopedOffice = (ctx.get(officePreviewAvailability) as { version?: number } | undefined)?.version === 1
      if (scopedOffice) bindings.push({ role: accountOfficeGeneration, resource: { kind: 'global' } })
      const execution = ctx.get(workspaceExecution) as { version?: number; openScope?: unknown } | undefined
      const userExecution = ctx.get('userExecution') as { provider?: unknown } | undefined
      const terminal = ctx.get('terminalController') as { create?: unknown } | undefined
      const scopedTerminal = scopedCreate && execution?.version === 1 && typeof execution.openScope === 'function'
        && typeof userExecution?.provider === 'function' && typeof terminal?.create === 'function'
      for (const id of workspaces) {
        const resource = { kind: 'workspace' as const, id: id as WorkspaceId }
        bindings.push({ role: ownedWorkspace, resource })
        if (scopedWorkspaceWrites) bindings.push({ role: ownedWorkspaceChanges, resource })
        if (scopedCreate) bindings.push({ role: workspaceSessionCreation, resource })
      }
      if (scopedCreate && sessions.subagentHistory) {
        for (const [child, parent] of sessions.subagentHistory(identity.user.id)) {
          bindings.push({ role: subagentHistory, resource: { kind: 'session', id: child as SessionId },
            condition: directChildOf(parent) })
        }
      }
      for (const id of sessionIds) {
        const resource = { kind: 'session' as const, id: id as SessionId }
        const isOrdinary = sessions?.isOrdinarySession?.(identity.user.id, id)
        bindings.push({ role: ownedSession, resource })
        if (scopedWorkspaceWrites) bindings.push({ role: ownWorkspaceSessionChanges, resource })
        if (scopedCreate) bindings.push({ role: accountSessionCommands, resource },
          { role: accountSessionFollow, resource, condition: followOwnSession },
          { role: ownSessionSlashCommands, resource, condition: isOrdinary ? executeOrdinarySlashCommand : executeOwnSlashCommand })
        if (scopedCreate && agentPresets) bindings.push({ role: ownSessionAgentPreset, resource, condition: selectOwnAgentPreset })
        if (trajectoryAllowed) bindings.push({ role: accountTrajectory, resource })
        if (scopedAttachments) bindings.push({ role: accountSessionAttachment, resource })
        if (scopedFileUpload) bindings.push({ role: accountSessionFileUpload, resource, condition: scopedBinaryUploadOnly })
        if (scopedFiles) bindings.push({ role: accountWorkspaceFiles, resource })
        if (scopedOffice) bindings.push({ role: accountOfficePreview, resource })
        if (scopedTerminal && !isOrdinary) {
          bindings.push({ role: accountSessionTerminal, resource })
        }
      }
      return bindings
    },
  }))
  ctx.on('platform/workspace-ownership-changed', () => ctx.remoteAccess.invalidate())
  ctx.on('platform/session-ownership-changed', () => ctx.remoteAccess.invalidate())
  ctx.on('user-auth/session-revoked', () => ctx.remoteAccess.invalidate())
  ctx.inject([ordinaryChat], active => {
    active.remoteAccess.invalidate()
    active.effect(() => () => active.remoteAccess.invalidate())
  })
  ctx.inject(['accountApprovals'], active => {
    active.remoteAccess.invalidate()
    active.effect(() => () => active.remoteAccess.invalidate())
  })
  ctx.inject([scheduleAvailability], active => {
    active.remoteAccess.invalidate()
    active.effect(() => () => active.remoteAccess.invalidate())
  })
  ctx.inject([directoryPickerAvailability], active => {
    active.remoteAccess.invalidate()
    active.effect(() => () => active.remoteAccess.invalidate())
  })
  ctx.inject([workspaceFileAvailability], active => {
    active.remoteAccess.invalidate()
    active.effect(() => () => active.remoteAccess.invalidate())
  })
  ctx.inject([agentPresetsAvailability], active => {
    active.remoteAccess.invalidate()
    active.effect(() => () => active.remoteAccess.invalidate())
  })
  ctx.inject([officePreviewAvailability], active => {
    active.remoteAccess.invalidate()
    active.effect(() => () => active.remoteAccess.invalidate())
  })
  ctx.inject([attachmentAuthority, 'attachments'], active => {
    active.remoteAccess.invalidate()
    active.effect(() => () => active.remoteAccess.invalidate())
  })
  ctx.inject(['fileUploads'], active => {
    active.remoteAccess.invalidate()
    active.effect(() => () => active.remoteAccess.invalidate())
  })
  ctx.inject([workspaceExecution, 'userExecution', 'terminalController'], active => {
    active.remoteAccess.invalidate()
    active.effect(() => () => active.remoteAccess.invalidate())
  })
}
