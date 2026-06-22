/*
 * lib/layout.ts — fallback layered layout.
 *
 * The bundled example carries no entry.canvas positions, so on load we place
 * nodes with a simple BFS layering from the conversation root: depth -> column,
 * order-within-depth -> row. Cross-conversation link targets are not laid out
 * here (they become portal nodes in the graph layer). Once a node is dragged,
 * its saved position wins; this only fills gaps.
 */

import type { ComposedModel, Key } from '@/types/model'
import { key } from '@/types/model'
import { WORLD_CENTER } from '@/lib/world'

const COL_W = 340
const ROW_H = 150
// Lay out around the world centre — the default viewport is centred there, so
// content placed here is visible on load even before any framing runs.
const ORIGIN_X = WORLD_CENTER - 400
const ORIGIN_Y = WORLD_CENTER - 300

export function autoLayoutConversation(model: ComposedModel, convKey: Key): Record<Key, { x: number; y: number }> {
  const conv = model.conversations[convKey]
  if (!conv) return {}
  const inThisConv = (k: Key) => {
    const e = model.entries[k]
    return e && e.module === conv.module && e.conversation_id === conv.id
  }

  const adj = new Map<Key, Key[]>()
  for (const l of model.links) {
    if (l.origin_module !== conv.module || l.origin_conversation_id !== conv.id) continue
    const ok = key(l.origin_module, l.origin_entry_id)
    const dk = key(l.destination_module, l.destination_entry_id)
    if (!adj.has(ok)) adj.set(ok, [])
    adj.get(ok)!.push(dk)
  }

  const root = key(conv.module, conv.root_entry_id)
  const depth = new Map<Key, number>()
  const queue: Key[] = []
  if (model.entries[root]) { depth.set(root, 0); queue.push(root) }

  while (queue.length) {
    const n = queue.shift()!
    const d = depth.get(n)!
    for (const nx of adj.get(n) ?? []) {
      if (!inThisConv(nx)) continue          // cross-conv handled as portals
      if (!depth.has(nx)) { depth.set(nx, d + 1); queue.push(nx) }
    }
  }

  // any entries not reached from root get appended at depth 0 (unreachable col)
  for (const e of Object.values(model.entries)) {
    if (e.module === conv.module && e.conversation_id === conv.id) {
      const k = key(e.module, e.id)
      if (!depth.has(k)) depth.set(k, 0)
    }
  }

  const rowByDepth = new Map<number, number>()
  const out: Record<Key, { x: number; y: number }> = {}
  // stable order: by id within depth
  const keys = [...depth.keys()].sort((a, b) => {
    const da = depth.get(a)!, db = depth.get(b)!
    if (da !== db) return da - db
    return model.entries[a].id - model.entries[b].id
  })
  for (const k of keys) {
    const d = depth.get(k)!
    const row = rowByDepth.get(d) ?? 0
    rowByDepth.set(d, row + 1)
    out[k] = { x: ORIGIN_X + d * COL_W, y: ORIGIN_Y + row * ROW_H }
  }
  return out
}
