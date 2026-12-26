const PATHS = {
  search: 'M13 13l4 4M14.5 8.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z',
  upload: 'M10 12V3m-3 3 3-3 3 3M4 10v6.5h12V10',
  shop: 'M3.5 8.5V17h13V8.5M2 8.5 4.5 3h11L18 8.5m-16 0c1.7 2 3.7 2 5.3 0 1.8 2 3.6 2 5.4 0 1.6 2 3.6 2 5.3 0M8 17v-4h4v4',
} as const

export function Icon({ kind, size = 16 }: { kind: keyof typeof PATHS; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[kind]} /></svg>
}

/**
 * Render the store's icon at the sidebar-provided dimensions.
 * @param props Sidebar icon sizing.
 * @returns A decorative storefront glyph.
 */
export function ShopIcon({ size }: { size: number }) {
  return <Icon kind="shop" size={size} />
}
