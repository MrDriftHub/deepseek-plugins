import type { Context } from '../../contracts/runtime.js'

export function registerPermissions(ctx: Context) {
  ctx.inject(['access.permissions'], scope => {
    const registry = scope.get('access.permissions') as { register(tree: object): () => void }
    scope.effect(() => registry.register({
      id: 'prompt', label: '提示词', children: [
        { id: 'settings', label: '提示词', type: 'page', children: [
          { id: 'system', label: '系统提示词', type: 'page' },
          { id: 'optimization', label: '问题优化', type: 'page' },
        ] },
      ],
    }))
  })
}
