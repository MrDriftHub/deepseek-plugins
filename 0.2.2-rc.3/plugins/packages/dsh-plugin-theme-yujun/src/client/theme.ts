import type { Context } from '@deepseek-ai/cordis'
import { colors } from '../../appearance.json'

const pair = (light: string, dark: string) => ({ light, dark })

// Both palettes are layers over the user's preference. They leave semantic
// success, warning and error colors, code highlighting and font choices alone.
const ink = pair(colors.text, '#faf3ea')
const accent = pair(colors.link, '#ff9f87')
const primary = pair(colors.primary, '#b53a23')
const hover = pair(colors.hover, '#cc472c')
const paper = pair('#fcfaf8', '#211e1c')
const elevated = pair('#fffefd', '#302b28')
const palette = {
  '--dsw-alias-bg-base': paper,
  '--dsw-alias-bg-layer-1': elevated,
  '--dsw-alias-bg-layer-2': pair('#fffefd', '#37302c'),
  '--dsw-alias-bg-module-platform': pair('#f6f1eb', '#3c342f'),
  '--dsw-alias-appearance-selected-fill': pair('#f8e8de', '#523126'),
  '--dsw-alias-appearance-selected-border': accent,
  '--dsw-alias-button-ghost-active-fill': pair('#efe6dd', '#473a32'),
  '--dsw-alias-brand-primary-new-colorprimary-new-color': accent,
  '--dsw-alias-label-primary': ink,
  '--dsw-alias-label-primary-bluish': ink,
  '--dsw-alias-label-secondary': pair('#564c44', '#e2d5c7'),
  '--dsw-alias-label-tertiary': pair('#73675e', '#c2b6ab'),
  '--dsw-alias-label-deep-diving': accent,
  '--dsw-alias-label-deep-diving-shimmer': ink,
  '--dsw-alias-border-l1': pair('#5a392413', '#ffedd918'),
  '--dsw-alias-border-l2': pair('#5a392429', '#ffedd92e'),
  '--dsw-alias-border-l3': pair('#5a392443', '#ffedd943'),
  '--dsw-alias-link': accent,
  '--dsw-alias-state-business-primary': accent,
  '--dsw-alias-state-business-tertiary': pair('#f9e9df', '#523126'),
  '--dsw-alias-interactive-bg-active': pair('#6a43241f', '#ffe2c525'),
  '--dsw-alias-interactive-bg-hover': pair('#6a432412', '#ffe2c514'),
  '--dsw-alias-interactive-bg-hover-solid': pair('#eee6dd', '#433b36'),
  '--dsw-alias-button-info-fill': primary,
  '--dsw-alias-button-info-hover': hover,
  '--dsw-specific-input-major': elevated,
  '--dsw-specific-sidebar-fill': pair('#f2ebe3', '#2a2420'),
}

interface ThemeService {
  overrideTokens(source: string, tokens: typeof palette): () => void
}

export function installPalette(ctx: Context) {
  const theme = ctx.get('theme') as ThemeService
  return theme.overrideTokens('dsh-plugin-theme-yujun', palette)
}
