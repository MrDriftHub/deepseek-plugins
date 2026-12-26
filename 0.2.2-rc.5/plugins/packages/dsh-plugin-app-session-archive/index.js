// The browser uses the account-authorized stock Gateway and Markdown route.
export function apply(ctx) {
  ctx.inject(['access.permissions'], scope => {
    const registry = scope.get('access.permissions')
    scope.effect(() => registry.register({
      id: 'archive', label: '数据管理', children: [
        { id: 'view', label: '数据管理', type: 'page', children: [
          { id: 'unarchived', label: '未归档', type: 'page' },
          { id: 'archived', label: '已归档', type: 'page' },
        ] },
      ],
    }))
  })
}
