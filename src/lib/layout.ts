/*
 * lib/layout.ts — layered auto-layout.
 *
 * Two callers: on load it fills gaps (the bundled example carries no
 * entry.canvas positions, so unplaced nodes get a spot; saved positions win),
 * and the toolbar's Auto-layout button re-lays-out a whole conversation.
 *
 * BFS layering from the conversation root: depth -> column, discovery order ->
 * row. Children are visited in their parent's PORT order (lib/ports
 * orderedOutgoing), so rows follow the wires and crossings stay low. Rows stack
 * by each node's real height when the caller can measure it (nodes grow with
 * their text), else a fixed row pitch. Nodes the root can't reach are laid out
 * as their own islands in bands below, each seeded from a node nothing in the
 * conversation points at. Cross-conversation targets are not laid out here
 * (they become portal nodes in the graph layer); detached Branch cases carry no
 * edge and are ignored.
 */

import type { ComposedModel, Key } from '@/types/model'
import { key } from '@/types/model'
import { orderedOutgoing } from '@/lib/ports'
import { WORLD_CENTER } from '@/lib/world'

const COL_W = 340
const ROW_H = 150          // row pitch when a node's height isn't known
const ROW_GAP = 28         // vertical gap between measured nodes
const BAND_GAP = 80        // extra space between islands
// Lay out around the world centre — the default viewport is centred there, so
// content placed here is visible on load even before any framing runs.
const ORIGIN_X = WORLD_CENTER - 400
const ORIGIN_Y = WORLD_CENTER - 300

export function autoLayoutConversation(
  model: ComposedModel,
  convKey: Key,
  heights?: Record<Key, number>,
): Record<Key, { x: number; y: number }> {
  const conv = model.conversations[convKey]
  if (!conv) return {}
  const members = Object.values(model.entries)
    .filter(e => e.module === conv.module && e.conversation_id === conv.id)
    .sort((a, b) => a.id - b.id)
    .map(e => key(e.module, e.id))
  const inConv = new Set(members)

  const next = (k: Key): Key[] => orderedOutgoing(model.entries[k], model.links)
    .filter(l => !l.detached)
    .map(l => key(l.destination_module, l.destination_entry_id))
    .filter(dk => inConv.has(dk))
  const hasIncoming = new Set<Key>()
  for (const k of members) for (const dk of next(k)) if (dk !== k) hasIncoming.add(dk)

  const out: Record<Key, { x: number; y: number }> = {}
  const colY = new Map<number, number>()   // next free y per column, this band
  let bandTop = ORIGIN_Y
  let bandBottom = ORIGIN_Y

  const place = (k: Key, d: number) => {
    const y = colY.get(d) ?? bandTop
    out[k] = { x: ORIGIN_X + d * COL_W, y }
    const h = heights?.[k]
    const nextY = y + (h != null ? h + ROW_GAP : ROW_H)
    colY.set(d, nextY)
    bandBottom = Math.max(bandBottom, nextY)
  }

  const layoutFrom = (start: Key) => {
    if (out[start]) return
    if (Object.keys(out).length) { bandTop = bandBottom + BAND_GAP; colY.clear() }
    const depth = new Map<Key, number>([[start, 0]])
    const queue: Key[] = [start]
    place(start, 0)
    while (queue.length) {
      const n = queue.shift()!
      const d = depth.get(n)!
      for (const nx of next(n)) {
        if (depth.has(nx) || out[nx]) continue
        depth.set(nx, d + 1)
        place(nx, d + 1)
        queue.push(nx)
      }
    }
  }

  const root = key(conv.module, conv.root_entry_id)
  if (inConv.has(root)) layoutFrom(root)
  for (const k of members) if (!hasIncoming.has(k)) layoutFrom(k)   // island heads
  for (const k of members) layoutFrom(k)                             // pure cycles
  return out
}
