import { requireValue } from '../contracts/state.js'

// Resolve the slot for each operation so an unplugged provider cannot remain in use.
export function accountFiles(ctx, method = 'withFiles') {
  const files = ctx.get('platform.accountFiles')
  requireValue(typeof files?.[method] === 'function', 503, '账号文件服务尚未就绪')
  return files
}
