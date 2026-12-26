import SkillRegistry from '@deepseek-ai/dsh-skill'
import { observe } from './registry.mjs'

// Only the disposable collector sees registrations. Keep identifiers, never
// skill instructions, resource paths, or account-specific provider data.
export default class IndexSkills extends SkillRegistry {
  register(skill) {
    const dispose = super.register(skill)
    observe(this.ctx, 'skills', skill.name)
    return dispose
  }

  registerProvider(create) {
    const ctx = this.ctx
    return super.registerProvider(control => {
      const provider = create(control)
      observe(ctx, 'skillProviders', provider.name)
      return provider
    })
  }
}
