import type { Context } from '@deepseek-ai/cordis'
import { registerHtmlRelativeImages } from './html-relative-images.tsx'

declare global {
  interface Window {
    __DSH_HARNESS_PATCHES_V1__?: readonly string[]
  }
}

export function apply(ctx: Context): void {
  if (window.__DSH_HARNESS_PATCHES_V1__?.includes('html-relative-images')) {
    ctx.inject(['documentPreviews', 'slots', 'locale', 'configForms', 'remote', 'remote.workspaceFiles'], registerHtmlRelativeImages)
  }
}
