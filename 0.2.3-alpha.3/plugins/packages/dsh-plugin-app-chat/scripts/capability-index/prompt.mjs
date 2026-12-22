import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { observe } from './registry.mjs'

export default class IndexPrompt extends SystemPrompt {
  section(spec) {
    const dispose = super.section(spec)
    observe(this.ctx, 'sections', spec.name)
    return dispose
  }

  context(spec) {
    const dispose = super.context(spec)
    observe(this.ctx, 'contexts', spec.name)
    return dispose
  }
}
