/*
 * lib/geometry.ts — wire geometry in WORLD coordinates (salvaged from the original editor).
 *
 * Edges live inside the .world transform, so they pan/zoom for free — no
 * viewport sync (the thing React Flow would otherwise buy). Paths are plain
 * cubic beziers from an output port to an input port, with horizontal control
 * handles whose length scales with the gap (so short and long edges both read
 * cleanly).
 */

export interface Pt { x: number; y: number }

/** Horizontal handle length: scales with the gap; a backward wire (target left of source) loops wider. */
function handleOf(from: Pt, to: Pt): number {
  const dx = to.x - from.x
  if (dx < 20) return Math.max(80, Math.min(260, -dx / 2 + Math.abs(to.y - from.y) / 3))
  return Math.max(40, Math.min(160, dx * 0.5))
}

/** Cubic bezier path 'd' from source (right-going) to target (left-arriving). */
export function edgePath(from: Pt, to: Pt): string {
  const handle = handleOf(from, to)
  const c1x = from.x + handle
  const c2x = to.x - handle
  return `M ${from.x} ${from.y} C ${c1x} ${from.y}, ${c2x} ${to.y}, ${to.x} ${to.y}`
}
