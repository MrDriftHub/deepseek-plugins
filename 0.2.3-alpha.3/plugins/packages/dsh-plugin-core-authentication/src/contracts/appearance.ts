export const tokens = {
  surface: '--dsw-alias-bg-layer-2', text: '--dsw-alias-label-primary',
  muted: '--dsw-alias-label-secondary', border: '--dsw-alias-border-l4',
  primary: '--dsw-alias-state-business-primary', hover: '--auth-hover', link: '--auth-link',
}

/** Independent declarative slots. Neither DOM nodes nor sign-in data cross this interface. */
export interface AccountSlotsV1 {
  brand: { version: 1, name: string, icon: string, touchIcon?: string }
  background: { version: 1, color?: string, src?: string }
  palette: { version: 1, colors: Partial<Record<keyof typeof tokens, string>> }
  providers: { version: 1, items: { id: string, label: string, icon?: string }[] }
  visual: { version: 1, type: 'none' }
    | { version: 1, type: 'image', src: string, motion?: 'none' | 'drift', still?: string, position?: number }
}
