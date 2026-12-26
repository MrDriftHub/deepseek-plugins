/** Durable account authentication for one exclusively owned storage unit. */
import { createHash, randomBytes, scrypt } from 'node:crypto'

import { base64, TOKEN, type PasswordHash } from '../repositories/records.js'

// Security parameters are part of the persisted algorithm, not user-controlled tunables.
const SCRYPT = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
export function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, Buffer.from(salt, 'base64url'), 32, SCRYPT, (error, digest) => error ? reject(error) : resolve(digest))
  })
}

export async function hashPassword(password: string): Promise<PasswordHash> {
  const salt = randomBytes(16).toString('base64url')
  return { algorithm: 'scrypt-v1', salt, digest: (await derive(password, salt)).toString('base64url') }
}

export function tokenHash(token: string): string | undefined {
  if (!TOKEN.test(token) || !base64(token, 32)) return undefined
  return createHash('sha256').update(token, 'utf8').digest('hex')
}
