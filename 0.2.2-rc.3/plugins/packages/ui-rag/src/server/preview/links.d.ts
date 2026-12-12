export function documentLink(path: string, action?: 'preview' | 'files', page?: number): string
export function webPreviewUrl(id: string, page?: number): string
export function citation(
  ctx: { get(name: 'webServer'): { getOrigin?(): string } | undefined },
  path: string,
  page?: number,
  publicOrigin?: string,
): string | undefined
