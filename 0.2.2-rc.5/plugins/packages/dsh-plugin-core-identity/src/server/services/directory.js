import { DirectoryError } from '../validators/organization.js'
import { hierarchy, lookup } from './hierarchy.js'
import { organizations } from './organizations.js'
import { memberships } from './memberships.js'

export function exposeDirectory(ctx, repository) {
  function consume(ticket, action) {
    const tickets = ctx.get('access.tickets')
    if (!tickets) throw new DirectoryError(403, 'denied')
    return tickets.consume(ticket, action)
  }
  function commands(domain, methods) {
    return Object.fromEntries(Object.entries(methods).map(([action, apply]) => [action, ticket => {
      const { draft, input } = consume(ticket, domain + '.' + action)
      return apply(draft, input)
    }]))
  }
  ctx.provide('identity.memberships', Object.freeze({
    ...repository.memberships,
    ...commands('memberships', memberships),
    forOrganization(ticket) {
      const { id } = consume(ticket, 'memberships.forOrganization')
      return lookup(repository.snapshot().organizations, id).members
    },
  }))
  ctx.provide('identity.directory', Object.freeze({
    ...hierarchy(repository.memberships.snapshot),
    ...commands('directory', organizations),
    snapshot(ticket) {
      consume(ticket, 'directory.read')
      return repository.snapshot()
    },
    commit: ticket => repository.commit(consume(ticket, 'directory.commit')),
  }))
}
