import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { MemoryStorage, MemoryStorageState, MemoryRequest } from '../contracts/persistence.ts'

export class Storage {
  constructor(private ctx: Context, private lifetime: AbortSignal) {}

  private slot() {
    this.lifetime.throwIfAborted()
    const slot = this.ctx.get('memory.storage') as MemoryStorage | undefined
    const state = this.ctx.get('memory.storage.state') as MemoryStorageState | undefined
    if (slot?.version !== 4 || state?.version !== 4 || !state.ready) throw new Error('记忆存储未就绪')
    return slot
  }

  async request<T>(request: MemoryRequest): Promise<T> {
    const slot = this.slot()
    const requestId = randomUUID()
    const reply = await slot.request<T>({ ...request, requestId })
    if (this.slot() !== slot || reply.requestId !== requestId) throw new Error('记忆存储请求已失效')
    return reply.result
  }
}
