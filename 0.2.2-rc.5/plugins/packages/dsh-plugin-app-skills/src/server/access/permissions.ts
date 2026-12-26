import type { Context } from '@deepseek-ai/cordis'

export function registerPermissions(ctx: Context): void {
  ctx.inject(['access.permissions'], scope => {
    const registry = scope.get('access.permissions') as { register(tree: object): () => void }
    scope.effect(() => registry.register({
      id: 'skills', label: '技能', children: [
        { id: 'browse', label: '技能', type: 'page', children: [
          { id: 'store', label: '技能商店', type: 'page' },
          { id: 'personal', label: '技能管理', type: 'page' },
        ] },
      ],
    }))
  })
}
