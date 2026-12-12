import type { IncomingMessage } from 'node:http'
import { posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { readSkillMarkdown, unpackSkill } from './archive.js'
import { MARKET_PATH, MARKET_READINESS_PATH, PERSONAL_SKILLS_PATH, MAX_ICON_BYTES, MAX_PACKAGE_BYTES, MarketError, object, skillId, type MarketAccess, type PersonalSkillListing } from './contract.js'
import { body, decode, httpFailure, json, marketCommandLimit, sameOrigin } from './http.js'
import { personalInstallId, unpackInstallArchive } from './enterprise-install.js'
import { ACCOUNT_CHANGED_EVENT, assertAuthority, CAPABILITY_ACCESS, CAPABILITY_BROWSE, HOST_AUTH_SERVICE, SESSION_REVOKED_EVENT, type HostAccount, type HostAuthorizationService, type HostState } from './host-state.js'
import { contentDigest, decodeInstruction, parseSkillDocument } from './skill-document.js'
import type { MarketStorage } from './index.js'
import { changeInstalledSkill, receiptDirectory, workspaceExecutionKey, workspaceOwnershipKey, writeSkill, type WorkspaceExecution, type WorkspaceOwnership } from './ssh-skill-writer.js'
import type { InstallationRecord, PublicationActor, MarketRepository } from './store.js'

interface RequestIdentity { user: { id: string }; session: { id: string } }
interface CentralAuth extends HostAuthorizationService {
  resolveManagementRequest(request: IncomingMessage): RequestIdentity | undefined
  authorizeSession(sessionId: string, capability: string): (RequestIdentity & HostAccount) | undefined
}

function ownership(ctx: Context): WorkspaceOwnership | undefined {
  const value = ctx.get(workspaceOwnershipKey) as WorkspaceOwnership | undefined
  return value?.version === 1 ? value : undefined
}

function execution(ctx: Context): WorkspaceExecution | undefined {
  const value = ctx.get(workspaceExecutionKey) as WorkspaceExecution | undefined
  return value?.version === 1 ? value : undefined
}

export function hasInstallationTargets(ctx: Context, accountId: string): boolean {
  return execution(ctx) !== undefined && ownership(ctx)?.workspace(accountId) !== undefined
}

function iconOf(value: unknown) {
  if (value === undefined) return undefined
  if (!object(value)) throw new MarketError('INVALID_ICON')
  const type = value.type
  const bytes = decode(value.bytes, MAX_ICON_BYTES)
  if (type === 'image/png' && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    || type === 'image/jpeg' && bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
    || type === 'image/webp' && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return { type, bytes }
  throw new MarketError('INVALID_ICON')
}

function parseUpload(input: Record<string, unknown>, publisherId: string) {
  const { filename } = input
  if (typeof filename !== 'string' || !/^[^\/\\\0-\x1f]{1,200}\.zip$/i.test(filename)) throw new MarketError('INVALID_UPLOAD')
  const zip = decode(input.zip, MAX_PACKAGE_BYTES), icon = iconOf(input.icon)
  const { document } = unpackSkill(zip)
  try {
    const { name, description } = parseSkillDocument(document)
    return { name, description, filename, publisherId, zip, icon }
  } catch { throw new MarketError('INVALID_SKILL') }
}

async function ownedInstallation(store: MarketRepository, accountId: string, id: string): Promise<InstallationRecord> {
  const receipt = await store.installation(accountId, id)
  if (receipt?.scope !== 'personal') throw new MarketError('NOT_FOUND', 404)
  return receipt
}

function personalMutation(path: string, input: Record<string, unknown>): { id: string; action: 'enable' | 'disable' | 'uninstall' } {
  const { id, enabled } = input
  if (!skillId(id)) throw new MarketError('NOT_FOUND', 404)
  if (path.endsWith('/uninstall') && Object.keys(input).length === 1) return { id, action: 'uninstall' }
  if (path.endsWith('/enable') && Object.keys(input).length === 2 && typeof enabled === 'boolean') {
    return { id, action: enabled ? 'enable' : 'disable' }
  }
  throw new MarketError('INVALID_REQUEST')
}

/** Authenticate the browser once and keep both file-tree dispatch and receipt recording on the central service. */
export function mountCentralMarket(ctx: Context, storage: MarketStorage, host: HostState, nodeExecutable: string, invalidateSkills: () => void): void {
  const lifetime = new AbortController()
  const writes = new Map<string, Promise<void>>()
  // Installs hold the publication while writing the account copy and its receipt.
  // Account-only changes never acquire a publication lock.
  async function writeOnce(target: readonly string[], run: () => Promise<void>): Promise<void> {
    const key = JSON.stringify(target)
    const previous = writes.get(key) ?? Promise.resolve()
    const task = previous.catch(() => {}).then(run)
    writes.set(key, task)
    try { await task } finally { if (writes.get(key) === task) writes.delete(key) }
  }
  ctx.effect(() => () => lifetime.abort(), 'skill marketplace: installation lifetime')
  ctx.inject(['webServer'], web => web.effect(() => web.webServer.register({
    kind: 'prefix', path: MARKET_PATH,
    async handler(request, response) {
      const disconnect = new AbortController()
      const abort = () => disconnect.abort()
      response.once('close', abort)
      try {
        const path = request.url ?? ''
        if (request.method === 'POST') sameOrigin(request)
        const auth = ctx.get(HOST_AUTH_SERVICE) as CentralAuth | undefined
        if (!auth?.resolveManagementRequest || !auth.authorizeSession) throw new MarketError('STATE_UNAVAILABLE', 503)
        let identity: RequestIdentity | undefined
        try { identity = auth.resolveManagementRequest(request) }
        catch { throw new MarketError('FORBIDDEN', 403) }
        if (!identity || auth.authorizeSession(identity.session.id, CAPABILITY_ACCESS)?.user.id !== identity.user.id) throw new MarketError('UNAUTHENTICATED', 401)
        const { user: { id: accountId }, session: { id: sessionId } } = identity
        const sessionOwnsAccount = () => auth.authorizeSession(sessionId, CAPABILITY_ACCESS)?.user.id === accountId
        const access = await host.access(accountId)
        if (!access) throw new MarketError('UNAUTHENTICATED', 401)
        const revision = host.revision(accountId)
        const publicationActor = async (): Promise<PublicationActor> => {
          disconnect.signal.throwIfAborted()
          lifetime.signal.throwIfAborted()
          await assertAuthority(host, access, revision)
          const current = auth.authorizeSession(sessionId, CAPABILITY_BROWSE)
          if (current?.user.id !== accountId) throw new MarketError('AUTHORIZATION_REVOKED', 403)
          return { accountId, canPublish: access.canPublish, admin: current.authorization.role === 'admin' }
        }
        async function withWorkspace<T>(run: (scope: Awaited<ReturnType<WorkspaceExecution['openScope']>>, signal: AbortSignal, check: () => Promise<void>) => Promise<T>): Promise<T> {
          if (!access?.canBrowse) throw new MarketError('FORBIDDEN', 403)
          const executor = execution(ctx)
          if (!executor) throw new MarketError('WORKSPACE_NOT_READY', 503)
          const revoked = new AbortController()
          const revoke = () => revoked.abort(new MarketError('AUTHORIZATION_REVOKED', 403))
          const events = ctx as unknown as { on(event: string, listener: (value: unknown) => void): () => void }
          const offSession = events.on(SESSION_REVOKED_EVENT, value => { if (value === sessionId) revoke() })
          const offAccount = events.on(ACCOUNT_CHANGED_EVENT, value => { if (object(value) && value.userId === accountId) revoke() })
          const signal = AbortSignal.any([disconnect.signal, lifetime.signal, revoked.signal, AbortSignal.timeout(60000)])
          const check = async () => {
            signal.throwIfAborted()
            await assertAuthority(host, access, revision)
            if (!sessionOwnsAccount()) throw new MarketError('AUTHORIZATION_REVOKED', 403)
          }
          try {
            await check()
            const scope = await executor.openScope(accountId, signal)
            try { await check(); return await run(scope, signal, check) }
            finally { await scope.dispose() }
          } catch (error) {
            revoked.signal.throwIfAborted()
            throw error
          } finally { offSession(); offAccount() }
        }
        if (request.method === 'GET' && path === MARKET_PATH) {
          if (!access.canBrowse) throw new MarketError('FORBIDDEN', 403)
          const items = await (await storage.store()).list(await publicationActor())
          const projection: MarketAccess = { ready: true, canBrowse: access.canBrowse, canInstall: access.canInstall, canPublish: access.canPublish }
          json(response, 200, { items, access: projection })
        } else if (request.method === 'GET' && path === MARKET_READINESS_PATH) {
          // Verify the same catalogue read as the storefront without returning its content.
          await (await storage.store()).list()
          json(response, 200, { ready: true })
        } else if (request.method === 'GET' && path.startsWith(MARKET_PATH + '/preview/')) {
          if (!access.canBrowse) throw new MarketError('FORBIDDEN', 403)
          const id = path.slice(MARKET_PATH.length + '/preview/'.length)
          if (!skillId(id)) throw new MarketError('NOT_FOUND', 404)
          const archive = await (await storage.store()).readPublishedArchive(id)
          if (!archive) throw new MarketError('NOT_FOUND', 404)
          await assertAuthority(host, access, revision)
          if (!sessionOwnsAccount()) throw new MarketError('AUTHORIZATION_REVOKED', 403)
          json(response, 200, { markdown: readSkillMarkdown(archive) })
        } else if (request.method === 'GET' && path.startsWith(MARKET_PATH + '/icon/')) {
          const id = path.slice(MARKET_PATH.length + '/icon/'.length)
          if (!skillId(id)) throw new MarketError('NOT_FOUND', 404)
          if (!access.canBrowse) throw new MarketError('FORBIDDEN', 403)
          const icon = await (await storage.store()).readIcon(id, accountId)
          if (!icon) throw new MarketError('NOT_FOUND', 404)
          await assertAuthority(host, access, revision)
          if (!sessionOwnsAccount()) throw new MarketError('AUTHORIZATION_REVOKED', 403)
          response.writeHead(200, { 'content-type': icon.type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' })
          response.end(icon.bytes)
        } else if (request.method === 'POST' && path === MARKET_PATH + '/publish') {
          if (!access.canPublish) throw new MarketError('FORBIDDEN', 403)
          const upload = await body(request)
          if (!sessionOwnsAccount()) throw new MarketError('AUTHORIZATION_REVOKED', 403)
          const current = await host.access(accountId)
          if (!current) throw new MarketError('UNAUTHENTICATED', 401)
          if (!current.canPublish) throw new MarketError('FORBIDDEN', 403)
          const skill = parseUpload(upload, accountId)
          json(response, 201, await (await storage.store()).publish(skill))
        } else if (request.method === 'POST' && path === MARKET_PATH + '/remove') {
          if (!access.canPublish) throw new MarketError('FORBIDDEN', 403)
          const input = await body(request, marketCommandLimit)
          const { id } = input
          if (!skillId(id) || Object.keys(input).length !== 1) throw new MarketError('INVALID_REQUEST')
          const store = await storage.store()
          await writeOnce(['publication', id], () => store.removePublication(id, publicationActor))
          json(response, 200, { ok: true })
        } else if (request.method === 'GET' && path === PERSONAL_SKILLS_PATH) {
          if (!access.canBrowse) throw new MarketError('FORBIDDEN', 403)
          const items = await (await storage.store()).listPersonal(accountId)
          await assertAuthority(host, access, revision)
          if (!sessionOwnsAccount()) throw new MarketError('AUTHORIZATION_REVOKED', 403)
          json(response, 200, { items } satisfies PersonalSkillListing)
        } else if (request.method === 'GET' && path.startsWith(PERSONAL_SKILLS_PATH + '/preview/')) {
          if (!access.canBrowse) throw new MarketError('FORBIDDEN', 403)
          const id = path.slice((PERSONAL_SKILLS_PATH + '/preview/').length)
          if (!skillId(id)) throw new MarketError('NOT_FOUND', 404)
          const store = await storage.store()
          const receipt = await ownedInstallation(store, accountId, id)
          const markdown = await withWorkspace(async (scope, signal, check) => {
            const fs = scope.context.get('fs')
            if (!fs) throw new MarketError('MARKET_UNAVAILABLE', 503)
            const expected = posix.join(receiptDirectory(scope.home, receipt), 'SKILL.md')
            if ((await fs.lstat(expected, undefined, signal))?.type !== 'file') throw new MarketError('NOT_FOUND', 404)
            const target = await fs.resolve(expected, { signal })
            if (fs.processPath(target) !== expected) throw new MarketError('NOT_FOUND', 404)
            const document = decodeInstruction(await fs.readBytes(target, signal, 256 * 1024))
            await check()
            const current = await ownedInstallation(store, accountId, id)
            if (current.enabled !== receipt.enabled || current.installedAt !== receipt.installedAt) throw new MarketError('NOT_FOUND', 404)
            return document
          })
          json(response, 200, { markdown })
        } else if (request.method === 'POST' && (path === PERSONAL_SKILLS_PATH + '/enable' || path === PERSONAL_SKILLS_PATH + '/uninstall')) {
          if (!access.canBrowse) throw new MarketError('FORBIDDEN', 403)
          const { id, action } = personalMutation(path, await body(request, marketCommandLimit))
          const store = await storage.store()
          const receipt = await ownedInstallation(store, accountId, id)
          await writeOnce(['account', accountId, receipt.name], async () => {
            const current = await ownedInstallation(store, accountId, id)
            const archive = await store.readArchive(current.skillId)
            if (!archive) throw new MarketError('NOT_FOUND', 404)
            const { files } = unpackInstallArchive(archive)
            await withWorkspace(async (scope, signal, check) => {
              try {
                receiptDirectory(scope.home, current)
                await changeInstalledSkill(scope, nodeExecutable, action, current.name, files, signal)
                await check()
                if (action === 'uninstall') await store.removeInstallation(accountId, id)
                else await store.setInstallationEnabled(accountId, id, action === 'enable')
              } finally {
                // Failed operations can leave the filesystem changed before the receipt commits.
                // Discard provider caches so reads verify both the receipt and the actual copy.
                invalidateSkills()
              }
            })
          })
          json(response, 200, { ok: true })
        } else if (request.method === 'POST' && path === MARKET_PATH + '/install') {
          if (!access.canBrowse) throw new MarketError('FORBIDDEN', 403)
          if (!access.canInstall) throw new MarketError('WORKSPACE_NOT_READY', 503)
          const id = personalInstallId(await body(request, marketCommandLimit))
          const store = await storage.store()
          await writeOnce(['publication', id], async () => {
            const archive = await store.readPublishedArchive(id)
            if (!archive) throw new MarketError('NOT_FOUND', 404)
            const { skill, files } = unpackInstallArchive(archive)
            await writeOnce(['account', accountId, skill.name], () => withWorkspace(async (scope, signal, check) => {
            const input = {
              userId: accountId, scope: 'personal' as const, skillId: id, name: skill.name,
              description: skill.description, invocation: skill.invocation, contentDigest: contentDigest(skill.content),
              files: files.map(file => ({ path: file.path, size: file.bytes.byteLength })),
              ...(skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse }),
            }
            await store.verifyInstallationTarget(input)
            const current = (await store.installations(accountId)).find(row => row.scope === 'personal' && row.skillId === id)
            await check()
            if (current?.enabled === false) return
            await writeSkill(scope, nodeExecutable, skill.name, files, signal)
            await check()
            const { installation } = await store.reserveInstallation(input)
            await check()
            await store.completeInstallation(installation.id)
            invalidateSkills()
            }))
          })
          json(response, 200, { ok: true })
        } else throw new MarketError('NOT_FOUND', 404)
      } catch (error) { httpFailure(response, error) }
      finally { response.off('close', abort) }
    },
  }), 'skill marketplace: central HTTP actions'))
}
