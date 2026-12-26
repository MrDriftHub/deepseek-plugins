import type { Context } from '../../contracts/runtime.js'
import type { SystemSettings } from '../system/settings.js'
import { sections, type Orders } from '../system/sections.js'

interface Ownership {
  accountOfSession(id: string): string | undefined
  ownsSession(account: string, id: string): boolean
  isOrdinarySession(account: string, id: string): boolean
}

export function registerWorkspace(ctx: Context, settings: SystemSettings) {
  // The public waterfall runs after the current preset and scoped masks have been resolved.
  ctx.inject(['platform.sessionOwnership', 'systemPrompt'], scope => {
    const owners = scope.get('platform.sessionOwnership') as Ownership
    const orders = scope.get('systemPrompt') as Orders
    scope.on('system-prompt/assemble', (assembly, context, next) => {
      const id = context.agent?.session.id
      const account = id && owners.accountOfSession(id)
      if (!id || !account || !owners.ownsSession(account, id) || owners.isOrdinarySession(account, id)
        || assembly.sections.some(section => section.complete)) return next()
      for (const spec of sections(orders, settings.workspace.get())) {
        const current = assembly.sections.find(s => s.name === spec.name)
        if (current) {
          if (!current.retire && current.text.trim()) current.text = spec.text
        } else if (spec.name === 'app-prompt:additional') {
          assembly.sections.push(spec)
        }
      }
      return next()
    })
  })
}
