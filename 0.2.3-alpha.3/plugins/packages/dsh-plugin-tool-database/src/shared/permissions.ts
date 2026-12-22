export const permission = { connections: 'database.connections' } as const
export const databasePermissions = {
  id: 'database', label: '数据库查询',
  children: [{ id: 'connections', label: '数据库查询', type: 'page' }],
} as const

export interface Registry {
  register(contribution: typeof databasePermissions): () => void
}
