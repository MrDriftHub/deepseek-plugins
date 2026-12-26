import { canMonitor, principal, revalidate } from '../access.js'
import { ensure } from '../protocol.js'
import { Journal } from './journal.js'
import { domainSpec, kinds, parseQuery, report } from './metrics.js'

export async function openMonitor(ctx, rag, can) {
  // Keep the previous monitor's domain and schema. The host grants a single
  // lease per domain, so only subscribe once the journal is exclusively open.
  const domain = await ctx.storageDomain.open(domainSpec)
  const journal = new Journal(domain, message => ctx.logger.warn(message))
  ctx.effect(() => () => journal.close(), 'ui-rag-eval: persist pending monitoring records')
  for (const kind of kinds) {
    ctx.on('rag/' + kind + '-finished', event => journal.append(kind, event))
  }

  return async (peer, req, signal) => {
    const auth = ctx.get('userAuth')
    const actor = principal(auth, peer, can, 'monitor')
    ensure(req.method === 'GET', 405, 'invalid')
    const query = parseQuery(new URL(req.url, 'http://localhost').searchParams)
    ensure(query, 400, 'invalid')
    const tab = { search: 'retrieval', index: 'indexing', read: 'reading' }[query.kind]
    ensure(actor.access[tab] === true, 403, 'denied')
    if (query.libraryId) {
      const library = await rag.getLibrary(peer, query.libraryId)
      signal.throwIfAborted()
      revalidate(auth, peer, actor)
      ensure(library?.id === query.libraryId && canMonitor(actor, library), 403, 'denied')
    } else {
      ensure(actor.access.global, 403, 'denied')
    }
    ensure(!journal.closed, 503, 'unavailable')
    return report(journal.records(), query)
  }
}
