import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access'

declare module '@deepseek-ai/cordis' {
  interface Events {
    'access/changed'(): void
    'platform/workspace-ownership-changed'(): void
    'platform/session-ownership-changed'(): void
  }
}

// These are optional Host contracts. The account authority never imports their owners.
const services = {
  workspaces: 'platform.workspaceOwnership',
  sessions: 'platform.sessionOwnership',
  execution: 'platform.workspaceExecution',
  ordinary: 'platform.ordinaryChat',
  attachmentScope: 'platform.attachmentScope',
  schedule: 'platform.scheduleAvailability',
  picker: 'platform.directoryPickerAvailability',
  files: 'platform.workspaceFileAvailability',
  presets: 'platform.agent-presets',
  office: 'platform.officePreviewAvailability',
  approvals: 'accountApprovals',
  attachments: 'attachments',
  uploads: 'fileUploads',
  agent: 'userExecution',
  terminal: 'terminalController',
} as const

interface WorkspaceOwnership {
  readonly accountScopedReads: boolean
  readonly accountScopedWrites: boolean
  workspaceIds(accountId: string): readonly string[]
}

interface SessionOwnership {
  readonly accountScopedReads: boolean
  readonly accountScopedCreates: boolean
  sessionIds(accountId: string): readonly string[]
  ownsSession(accountId: string, sessionId: string): boolean
  accountOfSession(sessionId: string): string | undefined
  subagentHistory?(accountId: string): Iterable<readonly [string, string]>
  isOrdinarySession?(accountId: string, sessionId: string): boolean
}

/** A directory may be ready before its account-filtered controller is mounted. */
export function sessionOwnership(ctx: Context): SessionOwnership | undefined {
  const sessions = ctx.get(services.sessions) as SessionOwnership | undefined
  return sessions?.accountScopedReads === true && typeof sessions.sessionIds === 'function' ? sessions : undefined
}

function implementsMethods(value: unknown, ...methods: string[]) {
  return value != null && methods.every(method => typeof (value as Record<string, unknown>)[method] === 'function')
}

/** Re-evaluate every grant on the live services, even between snapshot refreshes. */
export function accessCapabilities(ctx: Context) {
  const directory = ctx.get(services.workspaces) as WorkspaceOwnership | undefined
  const workspaces = directory?.accountScopedReads === true && typeof directory.workspaceIds === 'function' ? directory : undefined
  const sessions = sessionOwnership(ctx)
  const writeWorkspace = workspaces?.accountScopedWrites === true
  const createSession = sessions?.accountScopedCreates === true
  const ready = (key: string) => (ctx.get(key) as { available?: boolean } | undefined)?.available === true
  const attachments = createSession && implementsMethods(ctx.get(services.attachmentScope), 'withPeer')
    && (ctx.get(services.attachments) as { accountScopedAttachments?: number } | undefined)?.accountScopedAttachments === 1
  return {
    workspaces, sessions, writeWorkspace, createSession,
    approvals: createSession && implementsMethods(ctx.get(services.approvals), 'watch'),
    schedule: createSession && workspaces !== undefined && ready(services.schedule),
    picker: writeWorkspace && ready(services.picker),
    ordinary: createSession && typeof sessions.isOrdinarySession === 'function'
      && implementsMethods(ctx.get(services.ordinary), 'prepare', 'bind', 'accepts', 'restore', 'beforeInput'),
    presets: createSession && ready(services.presets),
    attachments,
    upload: attachments && implementsMethods(ctx.get(services.uploads), 'uploadStream', 'uploadImageStream'),
    files: sessions !== undefined && ready(services.files),
    office: sessions !== undefined && ready(services.office),
    terminal: createSession && implementsMethods(ctx.get(services.execution), 'openScope')
      && implementsMethods(ctx.get(services.agent), 'provider') && implementsMethods(ctx.get(services.terminal), 'create'),
  }
}

/** Revoke snapshots when an optional provider disappears or an ownership record changes. */
export function watchCapabilities(ctx: Context): void {
  const refresh = () => ctx.remoteAccess.invalidate()
  ctx.on('platform/workspace-ownership-changed', refresh)
  ctx.on('platform/session-ownership-changed', refresh)
  ctx.on('user-auth/session-revoked', refresh)
  ctx.on('access/changed', refresh)
  ctx.inject(['access.authorize'], active => {
    refresh()
    active.effect(() => refresh)
  })
  for (const key of Object.values(services)) {
    ctx.inject([key], active => {
      refresh()
      active.effect(() => refresh)
    })
  }
}
