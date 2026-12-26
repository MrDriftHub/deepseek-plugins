import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { ConnectionConfig } from '../../contracts/connection.js'

// The deployment supplies this key independently of the replaceable Web Profile.
function vaultKey(): Buffer {
  const encoded = process.env.DSH_DATABASE_TOOL_ENCRYPTION_KEY
  if (!encoded || !/^[a-f0-9]{64}$/i.test(encoded)) {
    throw new Error('DSH_DATABASE_TOOL_ENCRYPTION_KEY must contain a 32-byte hexadecimal key')
  }
  return Buffer.from(encoded, 'hex')
}

function target(c: ConnectionConfig) {
  return Buffer.from(JSON.stringify([c.id, c.host, c.port, c.user, c.database, c.sslMode, c.sslCa]))
}

export async function seal(items: ConnectionConfig[]) {
  const key = items.some(c => c.password !== undefined) ? vaultKey() : undefined
  const credentials: {id: string; encrypted: string}[] = []
  const connections = items.map(({ password, ...entry }) => {
    if (password !== undefined) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key!, iv)
      cipher.setAAD(target(entry))
      const body = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()])
      credentials.push({id: entry.id, encrypted: Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')})
    }
    return entry
  })
  return { connections, credentials }
}

export async function unseal(value: unknown) {
  const { connections, credentials } = value as {
    connections: ConnectionConfig[]; credentials: {id: string; encrypted: string}[]
  }
  if (!Array.isArray(connections) || !Array.isArray(credentials) || connections.some(c => 'password' in c))
    throw new Error('Invalid database connection store')
  const key = credentials.length ? vaultKey() : undefined
  const entries = new Map(connections.map(c => [c.id, { ...c }]))
  if (entries.size !== connections.length) throw new Error('Duplicate database connection')
  for (const {id, encrypted} of credentials) {
    const entry = entries.get(id)
    if (!entry || entry.password !== undefined) throw new Error('Invalid credential reference')
    const bytes = Buffer.from(encrypted, 'base64')
    const cipher = createDecipheriv('aes-256-gcm', key!, bytes.subarray(0,12))
    cipher.setAAD(target(entry))
    cipher.setAuthTag(bytes.subarray(12,28))
    entry.password = Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8')
  }
  return [...entries.values()]
}
