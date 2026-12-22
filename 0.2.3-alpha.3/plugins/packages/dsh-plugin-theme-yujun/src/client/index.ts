import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { BrandMark, BrandName, Landscape } from './Brand.tsx'
import { installPalette } from './theme.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'ordinary-chat.hero.frame': SlotMap['conversation.hero.frame']
    'ordinary-chat.hero.brand.mark': SlotMap['conversation.hero.brand.mark']
  }
}

export const inject = ['theme']

export function apply(ctx: Context): void {
  ctx.effect(() => installPalette(ctx), 'ui-brand: color palette')
  ctx.inject(['slots'], registerBrandSlots)
}

// Each slot has its own declaration lifetime, even within the same sidebar.
function registerBrandSlots(ctx: Context): void {
  ctx.slots.inject('sidebar.brand.mark', () =>
    ctx.slots.register({ name: 'sidebar.brand.mark' }, BrandMark))
  ctx.slots.inject('sidebar.brand.name', () =>
    ctx.slots.register({ name: 'sidebar.brand.name' }, BrandName))

  // A child slot has one declaring owner. Ordinary chat and the native
  // conversation can mount independently, both using the same owner props.
  ctx.slots.inject('conversation.hero.brand.mark', () =>
    ctx.slots.register({ name: 'conversation.hero.brand.mark' }, BrandMark))
  ctx.slots.inject('conversation.hero.frame', () =>
    ctx.slots.register({ name: 'conversation.hero.frame', id: 'yujun-landscape' }, Landscape))
  ctx.slots.inject('ordinary-chat.hero.brand.mark', () =>
    ctx.slots.register({ name: 'ordinary-chat.hero.brand.mark' }, BrandMark))
  ctx.slots.inject('ordinary-chat.hero.frame', () =>
    ctx.slots.register({ name: 'ordinary-chat.hero.frame', id: 'yujun-landscape' }, Landscape))
}
