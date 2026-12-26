import type { ModelSelection } from '../../contracts/composer'
import type { HistoryEntry } from '../../contracts/composer'
import type { Context } from '../../contracts/runtime'
import type { EnhancerConfig } from '../api/composer'

export interface WorkspaceContext {
  readonly selection?: ModelSelection
  readonly history: readonly HistoryEntry[]
}

interface EventEntry {
  readonly type: string
  readonly event: {
    readonly type: string
    readonly data: {
      readonly source?: { readonly kind: string }
      readonly content?: readonly Part[]
      readonly message?: { readonly content: readonly Part[] }
    }
  }
}

interface Part {
  readonly type: string
  readonly text?: string
}

interface SessionBinding {
  readonly session: {
    readonly projections: {
      faceOf(key: 'modelSelection'): { getSnapshot(): { next: ModelSelection | null } | undefined }
    }
  }
  readonly eventSource: {
    getSnapshot(): { readonly entries: readonly EventEntry[] }
  }
}

interface Sessions {
  binding(id: string): SessionBinding | undefined
}

interface Remote {
  readonly session: {
    modelCatalog(): Promise<{ ok: true; value: ModelCatalog } | { ok: false }>
  }
}

interface ModelCatalog {
  readonly default: ModelSelection
  readonly groups: readonly { readonly id: string; readonly models: readonly { readonly id: string }[] }[]
}

/** Read the official browser binding already owned by the composer; no session is opened here. */
export async function workspaceContext(ctx: Context, id: string, config: EnhancerConfig): Promise<WorkspaceContext> {
  const binding = (ctx.get('sessions') as Sessions | undefined)?.binding(id)
  const selected = binding?.session.projections.faceOf('modelSelection').getSnapshot()
  const history: HistoryEntry[] = []
  if (binding && config.historyMessages > 0) {
    const entries = binding.eventSource.getSnapshot().entries
    for (let index = entries.length - 1; index >= 0 && history.length < config.historyMessages; index--) {
      const { type, event } = entries[index]!
      if (type !== 'event') continue
      const role = event.type === 'user/message' && event.data.source?.kind === 'user' ? 'user'
        : event.type === 'assistant/message' ? 'assistant' : undefined
      if (!role) continue
      const parts = role === 'user' ? event.data.content : event.data.message?.content
      let text = ''
      for (const part of parts ?? []) {
        if (part.type !== 'text' || typeof part.text !== 'string' || part.text.trim() === '') continue
        text += (text === '' ? '' : '\n') + part.text.trim().slice(0, config.historyMessageChars - text.length)
        if (text.length >= config.historyMessageChars) break
      }
      text = text.trim().slice(0, config.historyMessageChars)
      if (text !== '') history.push({ role, text })
    }
    history.reverse()
  }
  if (selected?.next) return { selection: selected.next, history }
  const remote = ctx.get('remote') as Remote | undefined
  const catalog = await remote?.session?.modelCatalog?.()?.catch(() => undefined)
  if (!catalog?.ok) return { history }
  const selection = catalog.value.default
  const available = catalog.value.groups.some(group => group.id === selection.provider && group.models.some(model => model.id === selection.model))
  return available ? { selection, history } : { history }
}
