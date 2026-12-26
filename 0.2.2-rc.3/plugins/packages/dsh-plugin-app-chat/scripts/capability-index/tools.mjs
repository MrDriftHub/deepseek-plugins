import ToolsService from '@deepseek-ai/dsh-tools'
import { observe } from './registry.mjs'

export default class IndexTools extends ToolsService {
  register(tool, options) {
    const dispose = super.register(tool, options)
    observe(this.ctx, 'tools', tool.name)
    return dispose
  }
}
