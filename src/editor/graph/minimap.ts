/*
 * editor/graph/minimap.ts — the canvas minimap's geometry (no React, no DOM).
 *
 * The minimap shows the whole conversation scaled into a small box: the
 * world bounds of every item and backdrop (with a margin), fitted into the
 * box keeping the aspect ratio and centred. The viewport rectangle and a
 * click map through the same transform both ways. Whether it shows by
 * default: only when the conversation is not small (MINIMAP_MIN_NODES).
 */

export interface Box { x: number; y: number; w: number; h: number }

/** A conversation with fewer nodes than this hides its minimap unless the author turned it on. */
export const MINIMAP_MIN_NODES = 24

export interface MiniTransform {
  /** minimap pixels per world unit */
  scale: number
  /** the world point drawn at the minimap's (0, 0) */
  originX: number
  originY: number
}

/** The union of boxes, grown by `margin` world units; null when there are none. */
export function worldBounds(boxes: Iterable<Box>, margin = 80): Box | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const b of boxes) {
    minX = Math.min(minX, b.x); minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h)
  }
  if (minX === Infinity) return null
  return { x: minX - margin, y: minY - margin, w: maxX - minX + 2 * margin, h: maxY - minY + 2 * margin }
}

/** Fit world bounds into a width × height box, keeping the aspect ratio, centred. */
export function fitTransform(bounds: Box, width: number, height: number): MiniTransform {
  const scale = Math.min(width / bounds.w, height / bounds.h)
  return { scale, originX: bounds.x - (width / scale - bounds.w) / 2, originY: bounds.y - (height / scale - bounds.h) / 2 }
}

export const toMini = (t: MiniTransform, b: Box): Box => ({ x: (b.x - t.originX) * t.scale, y: (b.y - t.originY) * t.scale, w: b.w * t.scale, h: b.h * t.scale })

export const toWorld = (t: MiniTransform, x: number, y: number): { x: number; y: number } => ({ x: x / t.scale + t.originX, y: y / t.scale + t.originY })

/** The viewport (top-left x, y in world units) that centres the view of `viewW` × `viewH` world units on a minimap point. */
export function centreAt(t: MiniTransform, mx: number, my: number, viewW: number, viewH: number): { x: number; y: number } {
  const c = toWorld(t, mx, my)
  return { x: c.x - viewW / 2, y: c.y - viewH / 2 }
}

/** Whether the minimap shows: the author's choice, else automatically for conversations that are not small. */
export function minimapShown(pref: 'auto' | 'show' | 'hide', nodes: number): boolean {
  return pref === 'show' || (pref === 'auto' && nodes >= MINIMAP_MIN_NODES)
}
