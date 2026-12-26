import type { RemoteAccessCondition, RemoteAccessRole } from '@deepseek-ai/dsh-api-remote-access/types'

export const accountEventsEndpoint = 'accountInteractions/watch'

export const workspaceFeed: RemoteAccessRole<'global'> = {
  name: 'account-workspace-feed', resource: 'global', actions: ['workspace/follow'],
}
export const sessionFeed: RemoteAccessRole<'global'> = {
  name: 'account-session-feed', resource: 'global', actions: ['session/list', 'session/control', accountEventsEndpoint],
}
export const accountApprovalFeed: RemoteAccessRole<'global'> = {
  name: 'account-approval-feed', resource: 'global', actions: ['accountApprovals/watch'],
}
export const workspaceEntry: RemoteAccessRole<'global'> = {
  name: 'account-scoped-workspace-entry',
  resource: 'global',
  actions: ['workspace/create', 'workspace/initializeDefault'],
}
export const accountDirectoryPicker: RemoteAccessRole<'global'> = {
  name: 'account-directory-picker',
  resource: 'global',
  actions: ['directoryPicker/list', 'directoryPicker/createDirectory'],
}
export const ownedWorkspace: RemoteAccessRole<'workspace'> = {
  name: 'owned-workspace-feed',
  resource: 'workspace',
  actions: ['workspace/follow'],
}
export const ownedWorkspaceChanges: RemoteAccessRole<'workspace'> = {
  name: 'owned-workspace-changes', resource: 'workspace', actions: [
    'workspace/rename', 'workspace/delete', 'workspace/insertBefore', 'workspace/insertSessionBefore',
  ],
}
export const ownWorkspaceSessionChanges: RemoteAccessRole<'session'> = {
  name: 'own-workspace-session-changes', resource: 'session', actions: [
    'workspace/insertSessionBefore', 'workspace/archiveSession', 'workspace/unarchiveSession',
    'workspace/pinSession', 'workspace/unpinSession',
  ],
}
export const workspaceSessionCreation: RemoteAccessRole<'workspace'> = {
  name: 'workspace-session-creation', resource: 'workspace', actions: ['session/create'],
}
// Only an unaddressed native create may use the global binding. Explicit
// directories and session identifiers must still pass their own resource checks.
export const ordinarySessionCreation: RemoteAccessRole<'global'> = {
  name: 'account-ordinary-session-create', resource: 'global', actions: ['session/create'],
}
export const createWithoutWorkspace: RemoteAccessCondition<'global'> = ({ args }) => {
  if (args === undefined) return { kind: 'allow' }
  const request = args.request as { workspaceId?: unknown; cwd?: unknown; sessionId?: unknown } | undefined
  return request && request.workspaceId === undefined && request.cwd === undefined && request.sessionId === undefined
    ? { kind: 'allow' } : { kind: 'deny', reason: 'ordinary-session-only' }
}
export const ownedSession: RemoteAccessRole<'session'> = {
  name: 'owned-session', resource: 'session', actions: [
    'session/list', 'session/control', 'session/events', 'session/page', 'session/observeEvent',
    'session/projections', 'session/observeProjections', 'goals/get', 'messageFeedback/list',
    'event:api-session/activity', 'event:api-session/added', 'event:api-session/error',
    'event:api-session/removed', 'event:api-session/status',
  ],
}
export const ownedSessionWorkspace: RemoteAccessRole<'session'> = {
  name: 'owned-session-workspace', resource: 'session', actions: ['workspace/follow'],
}
export const accountPermissionCatalog: RemoteAccessRole<'global'> = {
  name: 'account-permission-catalog', resource: 'global', actions: [
    'permissionPresets/catalog', 'event:permission-presets/catalog-changed', 'event:commands/change',
    'event:plugin-manager/changed',
  ],
}
export const ownSessionSlashCommands: RemoteAccessRole<'session'> = {
  name: 'own-session-slash-commands', resource: 'session', actions: ['commands/execute'],
}
export const accountSessionCommands: RemoteAccessRole<'session'> = {
  name: 'account-session-commands', resource: 'session', actions: [
    'session/create', 'session/rename', 'session/cancel', 'session/selectModel', 'session/prompt', 'session/updateQueue',
    'commands/list', 'skills/list', 'userQuestions/attachWait', 'userQuestions/answer',
    'goals/create', 'goals/edit', 'goals/pause', 'goals/resume', 'goals/complete', 'goals/clear',
    'messageFeedback/put', 'messageFeedback/delete', 'sessionFeedback/record', 'agentTeams/setEnabled',
  ],
}
export const accountModelCatalog: RemoteAccessRole<'global'> = {
  name: 'account-model-catalog', resource: 'global', actions: [
    'session/modelCatalog', 'event:llm/adapters-updated', 'event:llm/models-updated',
  ],
}
export const accountAgentPresetCatalog: RemoteAccessRole<'global'> = {
  name: 'account-agent-preset-catalog', resource: 'global', actions: ['agentPresets/list'],
}
export const ownSessionAgentPreset: RemoteAccessRole<'session'> = {
  name: 'own-session-agent-preset', resource: 'session', actions: ['agentPresets/select'],
}
export const platformSettingsRead: RemoteAccessRole<'global'> = {
  name: 'platform-settings-read', resource: 'global', actions: [
    'settings/describe', 'web/listProviders', 'event:settings/document-updated', 'event:web/providers-changed',
  ],
}
export const platformSettingsWrite: RemoteAccessRole<'global'> = {
  name: 'platform-settings-write', resource: 'global', actions: [
    'settings/update', 'settings/replace', 'settings/mutate',
  ],
}
export const accountSchedule: RemoteAccessRole<'global'> = {
  name: 'account-schedule', resource: 'global', actions: [
    'schedule/catalog', 'schedule/list', 'schedule/view', 'schedule/history', 'schedule/create', 'schedule/edit',
    'schedule/run', 'schedule/deleteInactive', 'schedule/deliveryLimits', 'event:schedule/changed',
  ],
}
export const accountSessionFollow: RemoteAccessRole<'session'> = {
  name: 'account-session-follow', resource: 'session', actions: ['session/follow'],
}
// A child does not inherit the root's commands, file access, terminal or workspace membership.
export const subagentHistory: RemoteAccessRole<'session'> = {
  name: 'account-subagent-history', resource: 'session',
  actions: ['session/follow', 'session/page', 'session/events', 'session/projections'],
}

export function directChildOf(parentSessionId: string): RemoteAccessCondition<'session'> {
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
export const accountSessionAttachment: RemoteAccessRole<'session'> = {
  name: 'account-session-attachment', resource: 'session', actions: ['session/attachment'],
}
export const accountWorkspaceFiles: RemoteAccessRole<'session'> = {
  name: 'account-workspace-files', resource: 'session', actions: [
    'workspaceFiles/read', 'workspaceFiles/readBytes', 'workspaceFiles/stat',
    'workspaceFiles/list', 'workspaceFiles/search', 'workspaceFiles/changes',
  ],
}
export const accountOfficeGeneration: RemoteAccessRole<'global'> = {
  name: 'account-office-generation', resource: 'global', actions: ['officeKit/generation'],
}
export const accountOfficePreview: RemoteAccessRole<'session'> = {
  name: 'account-office-preview', resource: 'session', actions: ['officeKit/render'],
}
export const accountSessionFileUpload: RemoteAccessRole<'session'> = {
  name: 'account-session-file-upload', resource: 'session', actions: ['fileUploads/upload'],
}
export const accountSessionTerminal: RemoteAccessRole<'session'> = {
  name: 'account-session-terminal', resource: 'session', actions: [
    'terminal/environment', 'terminal/shells', 'terminal/list', 'terminal/create', 'terminal/watch',
    'terminal/retain', 'terminal/attach', 'terminal/rename', 'terminal/close',
  ],
}

export const followOwnSession: RemoteAccessCondition<'session'> = ({ args, resource }) => {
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

export const executeOrdinarySlashCommand = slashCommandPolicy(new Set(['compact', 'feedback']))
export const executeOwnSlashCommand = slashCommandPolicy(new Set(['compact', 'feedback', 'goal', 'permission', 'plan']))

export const selectOwnAgentPreset: RemoteAccessCondition<'session'> = ({ args, resource }) => {
  if (args === undefined) return { kind: 'allow' }
  return args.agentId === resource.id && typeof args.agentPreset === 'string'
    && args.agentPreset.trim() !== '' && args.agentPreset !== 'cordis'
    ? { kind: 'allow' }
    : { kind: 'deny', reason: 'unsupported-agent-preset-selection' }
}

// The stock composer uses this action to show file intake. Its browser worker
// sends raw bytes through the separately authenticated attachment route. The
// stock encoded RPC does not establish the account's attachment scope.
export const scopedBinaryUploadOnly: RemoteAccessCondition<'session'> = ({ args }) => args === undefined
  ? { kind: 'allow' }
  : { kind: 'deny', reason: 'binary-upload-required' }
