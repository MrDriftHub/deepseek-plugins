import type { Context } from '../../contracts/runtime.js'
import type { SystemSettings } from '../system/settings.js'
import { sections, type Orders } from '../system/sections.js'

interface ChatPromptSlot { register(resolve: () => ReturnType<typeof sections>): () => void }

export function registerOrdinary(ctx: Context, settings: SystemSettings) {
  ctx.inject(['chat.prompt', 'systemPrompt'], scope => {
    const slot = scope.get('chat.prompt') as ChatPromptSlot
    const orders = scope.get('systemPrompt') as Orders
    scope.effect(() => slot.register(() => sections(orders, settings.ordinary.get())), 'prompt: ordinary chat')
  })
}
