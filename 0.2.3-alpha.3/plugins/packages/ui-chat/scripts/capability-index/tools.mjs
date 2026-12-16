import ToolsService from '@deepseek-ai/dsh-tools'
import { observe } from './registry.mjs'

export default class IndexTools extends ToolsService {
  register(tool) {
    const dispose = super.register(tool)
    observe(this.ctx, 'tools', tool.name)
    if (tool.guidance) observe(this.ctx, 'sections', tool.guidance.section ?? 'tool:' + tool.name)
    return dispose
  }

  include(registry) {
    const dispose = super.include(registry)
    // The unscoped catalog includes tools offered only in particular Agent states.
    observe(this.ctx, 'registry', registry)
    return dispose
  }
}
