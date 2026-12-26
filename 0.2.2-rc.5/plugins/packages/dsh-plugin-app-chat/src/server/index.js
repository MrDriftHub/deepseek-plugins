import { createHash } from 'node:crypto'
import { policy } from './session/runtime.js'
import { policyStore } from './policy/store.js'
import { createPromptSlot } from './prompt-slot.js'

export { policy }
export const name = 'ordinary-chat'
export const inject = ['persistence.chat', 'webServer', 'userAuth', 'platform.sessionOwnership',
  'platform.workspaceOwnership', 'platform.accountFiles']
const key = 'platform.ordinaryChat'

export async function apply(ctx) {
  const owners = ctx.get('platform.sessionOwnership')
  const homes = ctx.get('platform.workspaceOwnership')
  if (typeof owners?.isOrdinarySession !== 'function' || typeof owners.sessionIds !== 'function'
    || typeof homes?.ensureAccountHome !== 'function' || typeof homes.accountHome !== 'function'
    || typeof ctx.get('platform.accountFiles')?.ensurePrivateDirectory !== 'function') return
  const storage = ctx.get('persistence.chat')
  if (storage?.version !== 1) throw Error('Chat storage unavailable')
  const policies = policyStore(ctx.logger, storage.policy)
  await policies.init()
  const prompt = createPromptSlot()
  ctx.effect(() => ctx.provide('chat.prompt', prompt.slot))
  ctx.effect(() => ctx.provide(key, policy(ctx, policies, prompt)))
  const account = peer => {
    if (peer?.principal?.kind !== 'dshAccount') return
    const identity = ctx.get('userAuth')?.identityOf(peer)
    const id = identity?.user?.id
    if (id && peer.principal.accountId === id && identity.authorization.capabilities.includes('system.self.access')) return id
  }
  // Workspace restoration starts before the chat client mounts. Publish only
  // the home policy here; session IDs still require the account-scoped route.
  ctx.on('webserver/index-inject', (table, peer) => {
    if (owners.accountScopedCreates && homes.accountScopedWrites && policies.current().autoOpen && account(peer)) {
      table.push({ kind: 'global', name: 'DSH_EXTERNAL_SESSION_HOME', value: true })
    }
  })
  // Only expose account-scoped eligibility and ids. The native session APIs
  // already carry the authorized titles, history, attachments and drafts.
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix', path: '/plugins/ui-chat/v1', auth: 'required',
    handler(req, res, peer) {
      res.setHeader('Cache-Control', 'private, no-store')
      const id = account(peer)
      if (!id) return res.writeHead(403).end()
      if (req.method !== 'GET' || req.url !== '/plugins/ui-chat/v1/state') return res.writeHead(404).end()
      if (!owners.accountScopedCreates || !homes.accountScopedWrites) return res.writeHead(503).end()
      const sessionIds = owners.sessionIds(id).filter(sid => owners.isOrdinarySession(id, sid))
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({
        autoOpen: policies.current().autoOpen, sessionIds,
        accountKey: createHash('sha256').update('ordinary/v1/' + id).digest('hex'),
      }))
    },
  }))
}
