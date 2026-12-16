// Register only on the ordinary Agent's layer. A nearer non-invocable
// candidate shadows the original for discovery, explicit /name and skill().
const provider = 'ordinary-chat-policy'
const invocation = { modelInvocable: false, userInvocable: false }

export function bindSkills(agentCtx) {
  const registry = agentCtx.get('skills')
  let current, invalidate
  return policy => {
    if (!registry) return
    current = policy
    // A provider name must be unique within a scope. Keep one registration
    // for the Agent lifetime and invalidate cached views on policy changes.
    if (invalidate) return invalidate()
    if (!policy.skills.size && !policy.skillProviders.size) return
    registry.registerProvider(control => {
      invalidate = control.invalidate
      return {
        name: provider,
        list: options => masks(registry, current, options),
        async get() { return undefined },
      }
    })
  }
}

async function masks(registry, { skills, skillProviders }, { cwd, signal }) {
  const hidden = new Set(skills)
  if (skillProviders.size) {
    // No scope means the host view, excluding our own Agent layer.
    // Dynamic providers can add names after the offline collection.
    const entries = await registry.list({ cwd, signal })
    for (const entry of entries) {
      if (skillProviders.has(entry.provider)) hidden.add(entry.name)
      else if (entry.provider !== 'runtime') hidden.delete(entry.name)
    }
  }
  return Array.from(hidden, name => ({
    name, provider, invocation, source: 'runtime', rank: 0, locator: name,
    description: 'Unavailable in ordinary chat',
  }))
}
