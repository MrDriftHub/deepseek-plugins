import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

// The deployment supplies this key independently of the replaceable Web Profile.
function vaultKey(): Buffer {
  const encoded = process.env.DSH_MODELS_ENCRYPTION_KEY
  if (!encoded || !/^[a-f0-9]{64}$/i.test(encoded)) {
    throw new Error('DSH_MODELS_ENCRYPTION_KEY must contain a 32-byte hexadecimal key')
  }
  return Buffer.from(encoded, 'hex')
}

export async function sealCredential(ref: string, secret: string): Promise<string> {
  const key = vaultKey()
  try {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.from(ref))
    const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
  } finally { key.fill(0) }
}

export async function openCredential(ref: string, sealed: string): Promise<string> {
  const data = Buffer.from(sealed, 'base64')
  if (data.length <= 28 || data.toString('base64') !== sealed) throw new Error('Invalid model credential')
  const key = vaultKey()
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
    decipher.setAAD(Buffer.from(ref))
    decipher.setAuthTag(data.subarray(12, 28))
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')
  } finally { key.fill(0) }
}
