/*
 * bdf4/autolayout.ts — left-to-right positions for a conversation's nodes.
 *
 * Editor data (§4: layout files), but it reads the format's routing, so it
 * lives beside routing.ts and walks a node's outputs through routesOf() —
 * the one description of where a node can go — rather than re-deriving
 * next / otherwise / cases / outcomes.
 *
 *   autoLayout(conv, size)        every node, from scratch
 *   placeMissing(conv, pos, size) only the nodes `pos` lacks, beside what is placed
 *
 * The layered layout: a breadth-first walk from the conversation's entries
 * (start first, then the others in name order), then from nodes nothing
 * points at, then whatever is left (pure cycles). A node's column is its
 * depth in that walk; columns are as wide as their widest node plus a gap.
 * Children are visited in port order, and each is placed at the height of
 * the port it hangs off when its column is free there, else just below the
 * column's last node — so rows never overlap whatever the node heights, and
 * wires stay short and mostly level. Sizes come from the caller (the editor
 * measures or estimates its rendered nodes); `portY` (optional) says how far
 * below a node's top each output port sits, in routesOf() order.
 */

import { routesOf } from './routing'
import type { ConversationFile, Position, Uid } from './types'

export interface NodeSize { w: number; h: number }

export interface AutoLayoutOptions {
  /** horizontal gap between columns (default 80) */
  colGap?: number
  /** vertical gap between nodes in a column (default 28) */
  rowGap?: number
  /** where the first entry goes (default 0, 0) */
  origin?: Position
  /** y offset of output port `i` (routesOf order) below the node's top; default 0 */
  portY?: (uid: Uid, i: number) => number
  /** y offset of the input port below a node's top; default 0 */
  inputY?: number
}

interface Edge { to: Uid; port: number }

/** Local successors of every node, in port order (cross-file targets are not on this canvas). */
function successors(conv: ConversationFile): Map<Uid, Edge[]> {
  const present = new Set(conv.nodes.map(n => n.uid))
  const out = new Map<Uid, Edge[]>()
  for (const n of conv.nodes) {
    const list: Edge[] = []
    routesOf(n, '').forEach((r, port) => { if (r.target !== undefined && present.has(r.target) && r.target !== n.uid) list.push({ to: r.target, port }) })
    out.set(n.uid, list)
  }
  return out
}

/** The order walks start from: entries (start first), then nodes nothing points at, then the rest. */
function roots(conv: ConversationFile, next: Map<Uid, Edge[]>): Uid[] {
  const present = new Set(conv.nodes.map(n => n.uid))
  const entries = Object.entries(conv.entries).sort(([a], [b]) => (a === 'start' ? -1 : b === 'start' ? 1 : a < b ? -1 : a > b ? 1 : 0))
  const pointed = new Set<Uid>()
  for (const list of next.values()) for (const e of list) pointed.add(e.to)
  return [
    ...entries.map(([, u]) => u).filter(u => present.has(u)),
    ...conv.nodes.map(n => n.uid).filter(u => !pointed.has(u)),
    ...conv.nodes.map(n => n.uid),
  ]
}

export function autoLayout(conv: ConversationFile, size: (uid: Uid) => NodeSize, opts: AutoLayoutOptions = {}): Record<Uid, Position> {
  return layered(conv, size, opts, new Set(conv.nodes.map(n => n.uid)))
}

/** Breadth-first layering of the nodes in `todo` (others are ignored). */
function layered(conv: ConversationFile, size: (uid: Uid) => NodeSize, opts: AutoLayoutOptions, todo: Set<Uid>): Record<Uid, Position> {
  const colGap = opts.colGap ?? 80, rowGap = opts.rowGap ?? 28
  const origin = opts.origin ?? { x: 0, y: 0 }
  const portY = opts.portY ?? (() => 0)
  const inputY = opts.inputY ?? 0
  const next = successors(conv)

  // 1. depth of every node
  const depth = new Map<Uid, number>()
  const order: Uid[] = []
  const parent = new Map<Uid, Edge & { from: Uid }>()
  for (const r of roots(conv, next)) {
    if (!todo.has(r) || depth.has(r)) continue
    depth.set(r, 0)
    order.push(r)
    for (let i = order.length - 1; i < order.length; i++) {
      const u = order[i]
      for (const e of next.get(u) ?? []) {
        if (!todo.has(e.to) || depth.has(e.to)) continue
        depth.set(e.to, depth.get(u)! + 1)
        parent.set(e.to, { ...e, from: u })
        order.push(e.to)
      }
    }
  }

  // 2. column x from the widest node of each column
  const colW: number[] = []
  for (const u of order) { const d = depth.get(u)!; colW[d] = Math.max(colW[d] ?? 0, size(u).w) }
  const colX: number[] = []
  let x = origin.x
  for (let d = 0; d < colW.length; d++) { colX[d] = x; x += (colW[d] ?? 0) + colGap }

  // 3. rows: at the parent's port height when free, else below the column's last node
  const pos: Record<Uid, Position> = {}
  const free: number[] = []
  let bottom = origin.y
  let floor = origin.y            // the top of the current island: nothing of it goes above
  for (const u of order) {
    const d = depth.get(u)!
    const p = parent.get(u)
    if (!p) floor = bottom        // a new walk starts below everything so far
    const want = p && pos[p.from] ? pos[p.from].y + portY(p.from, p.port) - inputY : floor
    const y = Math.max(want, free[d] ?? floor, floor)
    pos[u] = { x: colX[d], y }
    free[d] = y + size(u).h + rowGap
    bottom = Math.max(bottom, free[d])
  }
  return pos
}

/**
 * Positions for the nodes `placed` lacks (a file edited outside the editor, a node just created):
 * each goes to the right of its first placed predecessor, at its port's height, moved down until it
 * overlaps nothing; nodes with no placed predecessor are laid out as a block below everything.
 * Existing positions are never changed. Returns only the new positions.
 */
export function placeMissing(conv: ConversationFile, placed: Readonly<Record<Uid, Position>>, size: (uid: Uid) => NodeSize, opts: AutoLayoutOptions = {}): Record<Uid, Position> {
  const colGap = opts.colGap ?? 80, rowGap = opts.rowGap ?? 28
  const portY = opts.portY ?? (() => 0)
  const inputY = opts.inputY ?? 0
  const missing = conv.nodes.map(n => n.uid).filter(u => !placed[u])
  if (missing.length === 0) return {}
  const rects: { x: number; y: number; w: number; h: number }[] = []
  const all: Record<Uid, Position> = { ...placed }
  for (const [u, p] of Object.entries(placed)) { const s = size(u); rects.push({ ...p, w: s.w, h: s.h }) }
  const out: Record<Uid, Position> = {}
  const settle = (u: Uid, at: Position) => {
    const s = size(u)
    const p = { ...at }
    for (let moved = true; moved;) {
      moved = false
      for (const r of rects) {
        if (p.x < r.x + r.w + colGap / 2 && p.x + s.w + colGap / 2 > r.x && p.y < r.y + r.h + rowGap && p.y + s.h + rowGap > r.y) {
          p.y = r.y + r.h + rowGap
          moved = true
        }
      }
    }
    out[u] = p
    all[u] = p
    rects.push({ ...p, w: s.w, h: s.h })
  }

  // predecessors, in node order then port order
  const next = successors(conv)
  const preds = new Map<Uid, { from: Uid; port: number }[]>()
  for (const n of conv.nodes) for (const e of next.get(n.uid) ?? []) {
    const list = preds.get(e.to) ?? []
    list.push({ from: n.uid, port: e.port })
    preds.set(e.to, list)
  }
  const pending = new Set(missing)
  for (let progress = true; progress && pending.size;) {
    progress = false
    for (const u of [...pending]) {
      const p = (preds.get(u) ?? []).find(q => all[q.from])
      if (!p) continue
      const from = all[p.from]
      settle(u, { x: from.x + size(p.from).w + colGap, y: from.y + portY(p.from, p.port) - inputY })
      pending.delete(u)
      progress = true
    }
  }
  if (pending.size) {
    const top = rects.length ? Math.max(...rects.map(r => r.y + r.h)) + rowGap * 3 : opts.origin?.y ?? 0
    const left = rects.length ? Math.min(...rects.map(r => r.x)) : opts.origin?.x ?? 0
    const block = layered(conv, size, { ...opts, origin: { x: left, y: top } }, pending)
    for (const u of [...pending]) settle(u, block[u])
  }
  return out
}
