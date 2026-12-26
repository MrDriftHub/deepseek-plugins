import type {} from '@deepseek-ai/dsh-client-ui-slots'

/** The caller supplies no props. Configuration and credentials stay inside RAG. */
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotFactoryMap {
    'rag.settings': { scope: 'root' }
  }
}
