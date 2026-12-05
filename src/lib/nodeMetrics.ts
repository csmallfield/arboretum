import type { Key } from '@/types/model'

/*
 * lib/nodeMetrics.ts — measured node heights.
 *
 * A node's width is fixed (NODE_W) but its height grows with its text, so the
 * few callers that care about the real footprint — auto-layout row stacking
 * and frame-all bounds — read it from the rendered DOM. Offset sizes are in
 * world units (the canvas zoom is a CSS transform on an ancestor, which
 * offsetHeight ignores). Nodes not currently rendered are simply absent.
 */
export function measureNodeHeights(): Record<Key, number> {
  const out: Record<Key, number> = {}
  document.querySelectorAll<HTMLElement>('[data-node-root][data-node-id]').forEach(el => {
    const id = el.dataset.nodeId
    if (id && !id.startsWith('portal:')) out[id] = el.offsetHeight
  })
  return out
}
