/*
 * editor/graph/placement.ts — finding a free place on the canvas.
 *
 * One helper for every operation that puts something new on a conversation
 * (a node created beside its source or at a point, a node inserted on a
 * wire, the Call that Extract leaves, pasted and duplicated nodes): given
 * the boxes already there and a group of boxes to place (one box for one
 * node), find the nearest offset at which no box of the group overlaps any
 * box there, keeping a gap. Two searches:
 *
 *   'down'   straight down in steps (a node beside its source keeps its
 *            column: it lands level with the port, or under what is there)
 *   'near'   rings of growing distance around the wanted spot, nearest
 *            first, below before above, right before left (paste, a Call)
 *
 * Pure geometry: no React, no project; the callers (doc/edits.ts) take the
 * boxes from the canvas graph (graph.ts), so the measure is what is drawn.
 */

export interface Box { x: number; y: number; w: number; h: number }
export interface Offset { x: number; y: number }

/** Space kept between boxes (world units). */
export const GAP = { x: 20, y: 16 }

/** Whether two boxes overlap once each is grown by the gap. */
export function overlaps(a: Box, b: Box, gap = GAP): boolean {
  return a.x < b.x + b.w + gap.x && b.x < a.x + a.w + gap.x && a.y < b.y + b.h + gap.y && b.y < a.y + a.h + gap.y
}

const moved = (b: Box, o: Offset): Box => ({ x: b.x + o.x, y: b.y + o.y, w: b.w, h: b.h })

/** Whether a group, moved by `o`, overlaps nothing in `taken`. */
export function fits(taken: readonly Box[], group: readonly Box[], o: Offset = { x: 0, y: 0 }, gap = GAP): boolean {
  return group.every(g => { const m = moved(g, o); return taken.every(t => !overlaps(m, t, gap)) })
}

export interface FreeOptions {
  search?: 'down' | 'near'
  /** the step between candidate offsets (world units) */
  step?: number
  /** how many steps (down) or rings (near) to try before giving up and returning the last candidate */
  limit?: number
  gap?: { x: number; y: number }
}

/**
 * The offset to move `group` by so that it overlaps nothing in `taken`: {0, 0} when it already fits,
 * else the first free candidate of the search.
 */
export function findFreeOffset(taken: readonly Box[], group: readonly Box[], opts: FreeOptions = {}): Offset {
  const { search = 'near', step = 40, limit = 60, gap = GAP } = opts
  if (fits(taken, group, { x: 0, y: 0 }, gap)) return { x: 0, y: 0 }
  if (search === 'down') {
    for (let i = 1; i <= limit; i++) if (fits(taken, group, { x: 0, y: i * step }, gap)) return { x: 0, y: i * step }
    return { x: 0, y: limit * step }
  }
  for (let r = 1; r <= limit; r++) {
    // the ring of candidates at Chebyshev distance r, nearest (Euclidean) first; ties: below, right
    const ring: Offset[] = []
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) if (Math.max(Math.abs(i), Math.abs(j)) === r) ring.push({ x: i * step, y: j * step })
    ring.sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y) || b.y - a.y || b.x - a.x)
    for (const o of ring) if (fits(taken, group, o, gap)) return o
  }
  return { x: 0, y: limit * step }
}

/** A free top-left for one box of `w` × `h` wanted at `at`. */
export function findFreePosition(taken: readonly Box[], at: Offset, w: number, h: number, opts: FreeOptions = {}): Offset {
  const o = findFreeOffset(taken, [{ x: at.x, y: at.y, w, h }], opts)
  return { x: Math.round(at.x + o.x), y: Math.round(at.y + o.y) }
}

/** The smallest box around some boxes (null for none). */
export function boundsOf(boxes: readonly Box[]): Box | null {
  if (!boxes.length) return null
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y))
  return { x, y, w: Math.max(...boxes.map(b => b.x + b.w)) - x, h: Math.max(...boxes.map(b => b.y + b.h)) - y }
}
