import { requireAllowed } from '../../contracts/management.js'

// Ticket issuance stays private to the coordinator. A provider consumes the ticket
// synchronously, before returning any promise. No web input can stand in for it.
export function createTickets() {
  const pending = new WeakMap()
  const verifier = Object.freeze({
    consume(ticket, kind) {
      const issued = pending.get(ticket)
      requireAllowed(issued?.kind === kind)
      pending.delete(ticket)
      return issued.value
    },
  })
  return {
    verifier,
    invoke(provider, method, kind, value) {
      const ticket = Object.freeze({})
      pending.set(ticket, { kind, value })
      try { return provider[method](ticket) }
      finally { pending.delete(ticket) }
    },
  }
}
