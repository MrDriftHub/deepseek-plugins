export type SslMode = 'disable' | 'require' | 'verify-full'

export interface ConnectionPrompt {
  businessDescription: string
  usageGuide: string
}

export interface ConnectionConfig extends Partial<ConnectionPrompt> {
  id: string
  host?: string
  port?: number
  user?: string
  database?: string
  password?: string
  /** TLS 模式缺省时等价于 disable。 */
  sslMode?: SslMode
  /** verify-full 时用于校验服务端的 CA 证书（PEM 文本）。 */
  sslCa?: string
  tables?: string[]
  enabled?: boolean
}
