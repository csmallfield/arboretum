/*
 * editor/graph/heights.ts — measured node heights.
 *
 * A node's width is fixed by its type, its height grows with its text. The
 * rendered node reports its real height here (a ResizeObserver in
 * NodeView); auto-layout and frame-all read it, falling back to the
 * estimate in shapes.ts for nodes never rendered. Not reactive on purpose:
 * a height change must not re-render the canvas.
 */

import type { Node } from '@/bdf4'
import { estimateHeight, nodeWidth } from './shapes'

const measured = new Map<string, number>()

export function reportHeight(uid: string, h: number): void {
  measured.set(uid, h)
}

export function measuredHeight(uid: string): number | undefined {
  return measured.get(uid)
}

/** The size auto-layout uses: measured height when known, else the estimate. */
export function sizeOf(node: Node, collapsed: boolean): { w: number; h: number } {
  const est = estimateHeight(node, collapsed)
  const m = collapsed ? undefined : measured.get(node.uid)
  return { w: nodeWidth(node), h: m ?? est }
}
