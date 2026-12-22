// Adapted from DeepSeek Harness 0.2.3-alpha.3, compaction-image-offload.
// Copyright (c) 2026 DeepSeek. MIT license (see LICENSE).

/** Select and log permanent image omissions in current model-request order. */

import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import type { ImageOffloadTarget } from './projection.ts'

/**
 * Record one decision omitting the oldest retained input-image occurrences.
 * Assistant nodes carry model output and are excluded. Image indexes count
 * every occurrence, including previously offloaded ones, within each message.
 * @param session - session whose next request applies the decision.
 * @param sourceEventSeqs - input message events in the failed request's order.
 * @param count - additional retained occurrences the adapter needs omitted.
 * @returns whether any occurrence remained to offload.
 */
export function offloadOldestImages(session: Session, sourceEventSeqs: readonly SessionSeq[], count: number): boolean {
  if (!Number.isSafeInteger(count) || count < 1) return false
  const targets: ImageOffloadTarget[] = []
  for (const seq of sourceEventSeqs) {
    if (count === 0) break
    const event = session.eventAt(seq)
    if (event?.type !== 'user/message' && event?.type !== 'tool/result') continue
    const message = session.deriveEventMessage(event)
    if (!message) continue
    const imageIndexes: number[] = []
    let imageIndex = 0
    for (const block of message.content) {
      if (block.type !== 'image') continue
      const index = imageIndex++
      if (block.offloaded) continue
      imageIndexes.push(index)
      if (--count === 0) break
    }
    if (imageIndexes.length > 0) targets.push({ seq, imageIndexes })
  }
  if (targets.length === 0) return false
  session.append('image/offload', { targets })
  return true
}
