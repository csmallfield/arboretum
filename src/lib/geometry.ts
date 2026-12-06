/*
 * lib/geometry.ts — wire geometry in WORLD coordinates (salvaged from the original editor).
 *
 * Edges live inside the .world transform, so they pan/zoom for free — no
 * viewport sync (the thing React Flow would otherwise buy). Paths are plain
 * cubic beziers from an output port to an input port, with horizontal control
 * handles whose length scales with the gap (so short and long edges both read
 * cleanly). A wire back to a menu it came from can be drawn as a return stub
 * instead: a short wire ending in a chip that names its target (EdgeLayer).
 */

export interface Pt { x: number; y: number }

/** Horizontal handle length: scales with the gap; a backward wire (target left of source) loops wider. */
function handleOf(from: Pt, to: Pt): number {
  const dx = to.x - from.x
  if (dx < 20) return Math.max(80, Math.min(260, -dx / 2 + Math.abs(to.y - from.y) / 3))
  return Math.max(40, Math.min(160, dx * 0.5))
}

/**
 * Cubic bezier path 'd' from source (right-going) to target (left-arriving). A wire back to a node to
 * the left (a hub's loop) dips below both ends as a U, so it never runs along the forward wires.
 */
export function edgePath(from: Pt, to: Pt): string {
  if (to.x < from.x - 40) {
    const dx = from.x - to.x
    const drop = Math.min(320, 70 + dx * 0.16) + Math.max(0, (to.y - from.y) * 0.5)
    const bottom = Math.max(from.y, to.y) + drop
    return `M ${from.x} ${from.y} C ${from.x + 90} ${from.y}, ${from.x + 90} ${bottom}, ${from.x - 30} ${bottom} L ${to.x + 30} ${bottom} C ${to.x - 90} ${bottom}, ${to.x - 90} ${to.y}, ${to.x} ${to.y}`
  }
  const handle = handleOf(from, to)
  const c1x = from.x + handle
  const c2x = to.x - handle
  return `M ${from.x} ${from.y} C ${c1x} ${from.y}, ${c2x} ${to.y}, ${to.x} ${to.y}`
}

/** How far a return stub runs from its port before its chip. */
export const STUB_LEN = 28

/** A return stub: a short level wire from the port to where its chip starts. */
export function stubPath(from: Pt): string {
  return `M ${from.x} ${from.y} L ${from.x + STUB_LEN} ${from.y}`
}

/** The chip's width for a label (12px UI font, an arrow, padding). */
export const stubChipWidth = (label: string): number => Math.round(26 + label.length * 6.6)

/** The path a wire is drawn with: a stub when it is one, else the bezier. */
export function wirePath(from: Pt, to: Pt, stub: boolean): string {
  return stub ? stubPath(from) : edgePath(from, to)
}
