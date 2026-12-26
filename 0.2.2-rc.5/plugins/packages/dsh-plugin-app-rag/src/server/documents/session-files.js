import { z } from 'zod'
import { referenceId } from './originals.js'
import { RagError, requireValue } from '../contracts/state.js'

const ids = z.array(z.guid())
const ragTool = name => name === 'rag_search' || name === 'rag_read'

// Tool metadata survives truncation of the model-facing text and PTC log spills.
// Never carry titles, content, URLs or search terms into the projection.
export function fileMetadata(_args, value) {
  const rows = Array.isArray(value?.results) ? value.results : [value]
  const found = new Set()
  for (const row of rows) {
    if (typeof row?.path !== 'string') continue
    try {
      found.add(referenceId(row.path))
    } catch (error) {
      if (!(error instanceof RagError)) throw error
    }
  }
  return { ragFileIds: [...found] }
}

function resultIds(meta, content) {
  if (meta?.ragFileIds) return ids.safeParse(meta.ragFileIds).data ?? []
  // Older releases rendered one JSON text block. A spill notice is not a file.
  if (content?.length !== 1 || content[0]?.type !== 'text') return []
  let value
  try {
    value = JSON.parse(content[0].text)
  } catch {
    return []
  }
  return fileMetadata(null, value).ragFileIds
}

function merge(state, found) {
  if (!found.length) return state
  const unique = new Set(state.ids)
  for (const id of found) unique.add(id)
  return unique.size === state.ids.length ? state : { ...state, ids: [...unique] }
}

export const fileProjection = {
  key: 'uiRagFiles',
  stateVersion: 1,
  stateSchema: z.object({ ids, pending: z.array(z.string()) }),
  init: () => ({ ids: [], pending: [] }),
  apply(state, { type, data }) {
    switch (type) {
      case 'tool/call':
        return ragTool(data.name) ? { ...state, pending: [...state.pending, data.callId] } : state
      case 'tool/result': {
        const { message, meta } = data
        const call = message.source.callId
        if (!state.pending.includes(call)) return state
        const next = { ...state, pending: state.pending.filter(id => id !== call) }
        return message.isError ? next : merge(next, resultIds(meta, message.content))
      }
      case 'tool/ptc-dispatch':
        return ragTool(data.name) && !data.isError ? merge(state, resultIds(data.meta, data.content)) : state
      case 'turn/end':
        return state.pending.length ? { ...state, pending: [] } : state
      default:
        return state
    }
  },
  wire: { summary: false, viewSchema: ids, view: state => state.ids },
}

// Resolve against the viewer's current grants, including when replaying a fork.
export function resolveFiles(service, actor, input) {
  const parsed = ids.max(200).safeParse(input.ids)
  requireValue(parsed.success, 400, '文件列表无效')
  const files = []
  for (const id of new Set(parsed.data)) {
    try {
      const doc = service.document(actor, id)
      files.push({ id, name: doc.name })
    } catch (error) {
      if (!(error instanceof RagError && [403, 404].includes(error.status))) throw error
    }
  }
  return files
}
