import { writeFileSync, renameSync } from 'node:fs'
import { snapshot } from './registry.mjs'

export const inject = ['tools', 'systemPrompt', 'agentPresets', 'skills']
export function apply(ctx) {
  // Model an empty signed-out deployment for bundles with optional account hooks.
  // No session, user, secret, connection or account store is supplied.
  if (!ctx.get('userAuth')) ctx.provide('userAuth', { authorizeUser: () => undefined })
  if (!ctx.get('platform.sessionOwnership.v1')) ctx.provide('platform.sessionOwnership.v1', { version: 1, accountOfSession: () => undefined })
  let previous
  const emit = async () => {
    const file = '/tmp/model-capabilities.json'
    const catalog = await ctx.skills.list()
    const data = JSON.stringify({ version: 2, dsh: '0.2.3-alpha.3', plugins: snapshot(catalog) }, null, 2) + '\n'
    if (previous === data) return
    writeFileSync(file + '.tmp', data, { mode: 0o600 })
    renameSync(file + '.tmp', file)
    previous = data
  }
  // Plugin activation and lazy registries may settle after the last registration event.
  ctx.effect(() => {
    let timer, stopped = false
    const tick = async () => {
      await emit()
      if (!stopped) timer = setTimeout(tick, 200)
    }
    timer = setTimeout(tick, 200)
    return () => { stopped = true; clearTimeout(timer) }
  })
}
