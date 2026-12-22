import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** The caller supplies no props. Configuration and credentials stay inside RAG. */
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    'rag.settings': { scope: 'root' }
  }
}
