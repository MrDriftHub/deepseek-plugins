import type { IamPersistenceV1 } from '../contracts/iam.js'
import type { Context } from '@deepseek-ai/cordis'
import type { PoolClient } from 'pg'
import type { PostgresDatabase } from './index.js'
import { initialize, tables, type Tables } from './iam-schema.js'
import { secretStore } from '../settings/secrets.js'
import { authentication } from '../authentication/index.js'
import { identity } from '../identity/index.js'
import { access } from '../access/index.js'

export const name = 'iam-persistence-postgres'
export const inject = ['postgresPersistence']

export interface Storage {
  namespace: string
  tables: Tables
  run<T>(fn: (client: PoolClient) => Promise<T>): Promise<T>
  transaction<T>(fn: (token: object) => Promise<T>): Promise<T>
  client(token: object): PoolClient
}

export async function createIamPersistence(db: PostgresDatabase): Promise<IamPersistenceV1> {
  const t = tables(db)
  const secrets = secretStore(db, 'dsh_auth_settings')
  const namespace = db.namespace
  await db.transaction(client => initialize(client, t, namespace))
  // Tokens cannot expose a connection, cross providers or survive a transaction.
  const active = new WeakMap<object, PoolClient>()
  const store: Storage = {
    namespace, tables: t,
    run: fn => db.transaction(fn),
    transaction: fn => db.transaction(async client => {
      const token = Object.freeze({})
      active.set(token, client)
      try { return await fn(token) }
      finally { active.delete(token) }
    }),
    client(token) {
      const client = active.get(token)
      if (!client) throw new Error('Inactive IAM transaction')
      return client
    },
  }
  return Object.freeze({
    version: 1 as const,
    authentication: Object.freeze({
      ...authentication(store),
      readResetPassword: () => secrets.read('initial-password'),
      saveResetPassword: (value: string, authorize: () => void) => secrets.save('initial-password', value, authorize),
    }),
    identity: Object.freeze(identity(store)),
    access: Object.freeze(access(store)),
    transaction: store.transaction,
  })
}

export type { IamPersistenceV1 } from '../contracts/iam.js'

export async function apply(ctx: Context) {
  ctx.provide('persistence.iam', await createIamPersistence(ctx.postgresPersistence))
}
