import type { Context } from '@deepseek-ai/cordis'
import type { ChatPersistenceV1 } from '../contracts/chat.js'
import { documentStore } from './documents.js'

export const name = 'chat-persistence-postgres'
export const inject = ['postgresPersistence']

export function apply(ctx: Context) {
  const db = ctx.postgresPersistence
  ctx.provide('persistence.chat', Object.freeze({
    version: 1,
    policy: documentStore(db, 'dsh_chat_policy'),
  } satisfies ChatPersistenceV1))
}
