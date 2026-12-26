import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'

export function priceText(ctx: Context, text: string) {
  return ctx.tokenMeter.estimateMessage(createUserMessage({
    source: { kind: 'user' }, content: [{ type: 'text', text }],
  }))
}
