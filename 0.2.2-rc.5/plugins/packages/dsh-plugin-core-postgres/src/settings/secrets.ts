import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { PostgresDatabase } from '../database/index.js'
import { settingsRecords } from './records.js'

type Unit = 'dsh_rag_credentials' | 'dsh_auth_settings'

function encryptionKey() {
  const hex = process.env.DSH_SETTINGS_ENCRYPTION_KEY
  if (!hex || !/^[0-9a-f]{64}$/i.test(hex)) throw new Error('DSH_SETTINGS_ENCRYPTION_KEY must be a 32-byte hexadecimal key')
  return Buffer.from(hex, 'hex')
}

/** Ciphertext is bound to the namespace, owning plugin and credential identifier. */
export function secretStore(db: PostgresDatabase, unit: Unit) {
  const records = settingsRecords(db, unit)
  function aad(id: string) {
    if (!id || typeof id !== 'string') throw new Error('Invalid credential reference')
    return Buffer.from(JSON.stringify([db.namespace, unit, id]))
  }
  return Object.freeze({
    async read(id: string) {
      await records.prepare()
      const raw = await db.transaction(async client => {
        await records.check(client)
        return records.read(client, 'secrets', id)
      })
      if (raw === undefined) return
      if (typeof raw !== 'string') throw new Error('Invalid stored credential')
      const bytes = Buffer.from(raw, 'base64')
      if (bytes.length <= 28) throw new Error('Invalid stored credential')
      const cipher = createDecipheriv('aes-256-gcm', encryptionKey(), bytes.subarray(0, 12))
      cipher.setAAD(aad(id))
      cipher.setAuthTag(bytes.subarray(12, 28))
      return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8')
    },
    async save(id: string, text: string, authorize: () => void) {
      authorize()
      if (!text || typeof text !== 'string') throw new Error('Invalid credential')
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
      cipher.setAAD(aad(id))
      const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
      const value = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64')
      await records.prepare()
      await db.transaction(async client => {
        await records.check(client, true)
        authorize()
        await records.write(client, 'secrets', id, value)
        authorize()
      })
    },
    async remove(id: string) {
      await records.prepare()
      await db.transaction(async client => {
        await records.check(client, true)
        await records.remove(client, 'secrets', id)
      })
    },
  })
}
