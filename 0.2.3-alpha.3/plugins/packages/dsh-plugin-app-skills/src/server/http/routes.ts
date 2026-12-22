import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { startSkillAudit } from '../audit.js'
import { MARKET_PATH, PERSONAL_SKILLS_PATH } from '../../contracts/market.js'
import { authorizeRequest } from '../access/authorize-request.js'
import type { HostState } from '../access/host-state.js'
import type { SkillActions } from '../services/skill-actions.js'
import type { MarketStorage } from '../storage/repository.js'
import { handleMarketplace } from './marketplace.js'
import { handlePersonal } from './personal.js'
import { httpFailure, sameOrigin } from './transport.js'

export function mountMarketRoutes(ctx: Context, host: HostState, storage: MarketStorage, actions: SkillActions): void {
  const lifetime = new AbortController()
  ctx.effect(() => () => lifetime.abort(), 'skill marketplace: installation lifetime')
  ctx.inject(['webServer'], web => web.effect(() => web.webServer.register({
    kind: 'prefix', path: MARKET_PATH,
    async handler(request, response) {
      const disconnect = new AbortController()
      const abort = () => disconnect.abort()
      response.once('close', abort)
      const audit = startSkillAudit(ctx, request, response)
      try {
        const path = request.url ?? ''
        if (request.method === 'POST') sameOrigin(request)
        const session = await authorizeRequest(ctx, host, request, disconnect.signal, lifetime.signal)
        if (audit) audit.actorId = session.accountId
        const handle = path === PERSONAL_SKILLS_PATH || path.startsWith(PERSONAL_SKILLS_PATH + '/')
          ? handlePersonal : handleMarketplace
        await handle(request, response, session, storage, actions, audit)
      } catch (error) { httpFailure(response, error, audit) }
      finally { response.off('close', abort) }
    },
  }), 'skill marketplace: central HTTP actions'))
}
