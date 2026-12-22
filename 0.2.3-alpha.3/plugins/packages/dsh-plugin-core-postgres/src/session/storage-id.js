import { createHash } from 'node:crypto'

/** JSON quoting preserves every UTF-16 string, including NUL and isolated surrogates, before hashing.
 * @param {string} id
 */
export function storageId(id) {
  return createHash('sha256').update(JSON.stringify(id)).digest('hex')
}
