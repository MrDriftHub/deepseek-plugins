import type { Context } from '@deepseek-ai/cordis'
import type { DatabaseToolPersistenceV1 } from '../contracts/database-tool.js'
import { documentStore } from './documents.js'

export const name = 'database-tool-persistence-postgres'
export const inject = ['postgresPersistence']

export function apply(ctx: Context) {
  const db = ctx.postgresPersistence
  ctx.provide('persistence.databaseTool', Object.freeze({
    version: 1,
    connections: documentStore(db, 'dsh_database_connections'),
    prompts: documentStore(db, 'dsh_database_prompts'),
  } satisfies DatabaseToolPersistenceV1))
}
