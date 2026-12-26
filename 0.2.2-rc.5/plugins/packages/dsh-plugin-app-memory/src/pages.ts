// Only top-level pages in the memory center have navigation grants.
export const memoryPages = [
  { id: 'settings', label: '上下文压缩' },
] as const

export function visiblePages(can: (key: string) => boolean) {
  return memoryPages.filter((page) => can('memory.center.' + page.id))
}
