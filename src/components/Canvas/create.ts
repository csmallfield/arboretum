/*
 * components/Canvas/create.ts — what the add-node menu, the palette and the
 * canvas context menu offer, and creating one of them at a world point.
 */

import { NODE_TYPES, type NodeType } from '@/bdf4'
import { NODE_META } from '@/components/Node/meta'
import { SCENARIO_H, SCENARIO_W } from '@/editor/graph/graph'
import { itemAt } from '@/lib/canvasRegistry'
import { addNode, edits } from '@/store/editActions'
import { useProjectStore } from '@/store/projectStore'
import { useViewStore, type AddMenu } from '@/store/viewStore'

type Extra = 'note' | 'backdrop' | 'scenario'
export interface AddItem { key: NodeType | Extra; label: string; hint: string; swatch: string }

export const ITEMS: AddItem[] = [
  ...NODE_TYPES.map(t => ({ key: t, label: NODE_META[t].label, hint: NODE_META[t].hint, swatch: NODE_META[t].swatch })),
  { key: 'note', label: 'Note', hint: 'Free text on the canvas (never built)', swatch: 'sand' },
  { key: 'backdrop', label: 'Backdrop', hint: 'A titled, coloured group behind nodes', swatch: 'slate' },
  { key: 'scenario', label: 'Scenario', hint: 'A starting state to play from', swatch: 'periwinkle' },
]

/** Create what the menu offers at a world point (with the menu's wire, if it was opened from one). */
export function createAt(key: AddItem['key'], world: { x: number; y: number }, connect?: AddMenu['connect'], exactly = false): void {
  const v = useViewStore.getState()
  const doc = useProjectStore.getState().doc
  if (!v.address || !doc) return
  if (key === 'note') { const r = edits.addNote(doc, v.address, world); if (r.created) v.select(r.created, { kind: 'board', address: v.address, uid: r.created[0] }); return }
  if (key === 'backdrop') {
    // around the selected nodes when there are any, else a box where it was asked for
    const boxes = [...v.selected].map(id => itemAt(id)).filter((b): b is NonNullable<typeof b> => !!b)
    const rect = boxes.length
      ? { x: Math.min(...boxes.map(b => b.x)) - 30, y: Math.min(...boxes.map(b => b.y)) - 56, w: Math.max(...boxes.map(b => b.x + b.w)) - Math.min(...boxes.map(b => b.x)) + 60, h: Math.max(...boxes.map(b => b.y + b.h)) - Math.min(...boxes.map(b => b.y)) + 86 }
      : { x: world.x, y: world.y, w: 520, h: 320 }
    const r = edits.addBackdrop(doc, v.address, rect)
    if (r.created) v.select(r.created, { kind: 'board', address: v.address, uid: r.created[0] })
    return
  }
  if (key === 'scenario') {
    const start = connect?.uid ?? [...v.selected].find(u => u.startsWith('n_'))
    // left of the node it starts at, so its wire runs forward into it
    const at = start ? itemAt(start) : undefined
    const r = edits.addScenario(doc, v.address, at ? { x: at.x - SCENARIO_W - 70, y: at.y - SCENARIO_H - 24 } : world, start)
    if (r.created) v.select(r.created, { kind: 'scenario', address: v.address, uid: r.created[0] })
    return
  }
  addNode(key, connect ? null : world, connect ?? undefined, exactly)
}

