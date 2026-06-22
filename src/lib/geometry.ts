/*
 * lib/geometry.ts — edge geometry in WORLD coordinates (design §6).
 *
 * Edges live inside the .world transform, so they pan/zoom for free — no
 * viewport sync (the thing React Flow would otherwise buy). Paths are plain
 * cubic beziers from an output port to an input port, with horizontal control
 * handles whose length scales with the gap (so short and long edges both read
 * cleanly).
 */

export interface Pt { x: number; y: number }

/** World position of a port given the node's world top-left + the port offset. */
export function portWorld(nodePos: Pt, offset: Pt): Pt {
  return { x: nodePos.x + offset.x, y: nodePos.y + offset.y }
}

/** Cubic bezier path 'd' from source (right-going) to target (left-arriving). */
export function edgePath(from: Pt, to: Pt): string {
  const dx = Math.abs(to.x - from.x)
  const handle = Math.max(40, Math.min(160, dx * 0.5))
  const c1x = from.x + handle
  const c2x = to.x - handle
  return `M ${from.x} ${from.y} C ${c1x} ${from.y}, ${c2x} ${to.y}, ${to.x} ${to.y}`
}

/** Midpoint of the bezier (t=0.5) for badge / label placement. */
export function edgeMidpoint(from: Pt, to: Pt): Pt {
  const dx = Math.abs(to.x - from.x)
  const handle = Math.max(40, Math.min(160, dx * 0.5))
  const c1 = { x: from.x + handle, y: from.y }
  const c2 = { x: to.x - handle, y: to.y }
  const t = 0.5, mt = 1 - t
  const x = mt * mt * mt * from.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t * t * t * to.x
  const y = mt * mt * mt * from.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t * t * t * to.y
  return { x, y }
}
