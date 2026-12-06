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
 *   backEdges(conv)               the wires that return to an ancestor in flow order
 *
 * The layered layout: a depth-first walk from the conversation's entries
 * (start first, then the others in name order), then from nodes nothing
 * points at, then whatever is left (pure cycles), finds the back edges (a
 * hub's branches returning to it) and leaves them out, so the rest is
 * acyclic. A node's column is the longest path to it from its walk's root,
 * so every remaining wire runs left to right; nodes in a column are ordered
 * by barycenter sweeps (deterministic, fewer crossings) and each is placed
 * at the height of the port it hangs off when its column is free there,
 * else just below the column's last node — so rows never overlap whatever
 * the node heights, and wires stay short and mostly level. Each walk (an
 * island) gets its own band. Sizes come from the caller (the editor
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

/** A wire of a conversation that goes back to a node it came from: `route` indexes routesOf(from). */
export interface BackEdge { from: Uid; route: number; to: Uid }

/**
 * The wires that return to an ancestor in flow order: a depth-first walk from the walk roots (entries,
 * then unpointed nodes, then the rest), outputs in port order, marks an edge "back" when its target is
 * still on the walk's stack — a hub branch looping to its Choice, a retry looping to its question.
 * Every cycle has at least one back edge, and without them the graph is acyclic: auto-layout layers
 * the rest, and the editor may draw these as short return stubs instead of long loops.
 */
export function backEdges(conv: ConversationFile): BackEdge[] {
  return walk(conv, new Set(conv.nodes.map(n => n.uid))).back
}

interface Walk {
  /** island index of every node: the walk root that reached it first */
  island: Map<Uid, number>
  /** discovery order */
  order: Uid[]
  /** forward (non-back) edges within an island, in discovery and port order */
  forward: (Edge & { from: Uid })[]
  back: BackEdge[]
  /** reverse post-order (a topological order of the forward edges) per island */
  topo: Uid[][]
}

/** One iterative depth-first walk over the nodes in `todo` (others are ignored). */
function walk(conv: ConversationFile, todo: Set<Uid>): Walk {
  const next = successors(conv)
  const island = new Map<Uid, number>()
  const order: Uid[] = []
  const forward: (Edge & { from: Uid })[] = []
  const back: BackEdge[] = []
  const topo: Uid[][] = []
  const onStack = new Set<Uid>()
  for (const r of roots(conv, next)) {
    if (!todo.has(r) || island.has(r)) continue
    const k = topo.length
    const post: Uid[] = []
    const stack: { u: Uid; i: number }[] = [{ u: r, i: 0 }]
    island.set(r, k); order.push(r); onStack.add(r)
    while (stack.length) {
      const top = stack[stack.length - 1]
      const edges = next.get(top.u) ?? []
      if (top.i >= edges.length) { stack.pop(); onStack.delete(top.u); post.push(top.u); continue }
      const e = edges[top.i++]
      if (!todo.has(e.to)) continue
      if (onStack.has(e.to)) { back.push({ from: top.u, route: e.port, to: e.to }); continue }
      if (island.has(e.to)) { if (island.get(e.to) === k) forward.push({ ...e, from: top.u }); continue }
      forward.push({ ...e, from: top.u })
      island.set(e.to, k); order.push(e.to); onStack.add(e.to)
      stack.push({ u: e.to, i: 0 })
    }
    topo.push(post.reverse())
  }
  return { island, order, forward, back, topo }
}

/**
 * Layered layout of the nodes in `todo` (others are ignored): back edges (backEdges()) are left out,
 * every remaining edge goes left to right (a node's column is the longest path to it from its walk
 * root), nodes in a column are ordered by a few deterministic barycenter sweeps (fewer crossings),
 * and each island (one walk) gets its own band below the previous one.
 */
function layered(conv: ConversationFile, size: (uid: Uid) => NodeSize, opts: AutoLayoutOptions, todo: Set<Uid>): Record<Uid, Position> {
  const colGap = opts.colGap ?? 80, rowGap = opts.rowGap ?? 28
  const origin = opts.origin ?? { x: 0, y: 0 }
  const portY = opts.portY ?? (() => 0)
  const inputY = opts.inputY ?? 0
  const w = walk(conv, todo)
  const discovered = new Map(w.order.map((u, i) => [u, i]))
  const preds = new Map<Uid, (Edge & { from: Uid })[]>()
  const succs = new Map<Uid, (Edge & { from: Uid })[]>()
  for (const e of w.forward) {
    preds.set(e.to, [...(preds.get(e.to) ?? []), e])
    succs.set(e.from, [...(succs.get(e.from) ?? []), e])
  }
  const pos: Record<Uid, Position> = {}
  let top = origin.y
  for (const topo of w.topo) {
    // 1. columns: longest path from the island's root over forward edges
    const depth = new Map<Uid, number>()
    for (const u of topo) depth.set(u, Math.max(0, ...(preds.get(u) ?? []).map(e => (depth.get(e.from) ?? 0) + 1)))
    const cols: Uid[][] = []
    for (const u of [...topo].sort((a, b) => discovered.get(a)! - discovered.get(b)!)) (cols[depth.get(u)!] ??= []).push(u)
    // 2. order within columns: barycenter of the neighbours' rank (port order breaks ties inside a node)
    const rank = new Map<Uid, number>()
    const setRanks = (col: Uid[]) => col.forEach((u, i) => rank.set(u, i))
    cols.forEach(setRanks)
    const sweep = (col: Uid[], side: Map<Uid, (Edge & { from: Uid })[]>, end: 'from' | 'to') => {
      const key = new Map<Uid, number>()
      for (const u of col) {
        const es = side.get(u) ?? []
        key.set(u, es.length ? es.reduce((s, e) => s + rank.get(e[end])! + e.port / 64, 0) / es.length : rank.get(u)!)
      }
      col.sort((a, b) => key.get(a)! - key.get(b)! || discovered.get(a)! - discovered.get(b)!)
      setRanks(col)
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let d = 1; d < cols.length; d++) sweep(cols[d], preds, 'from')
      for (let d = cols.length - 2; d >= 0; d--) sweep(cols[d], succs, 'to')
    }
    for (let d = 1; d < cols.length; d++) sweep(cols[d], preds, 'from')
    // 3. column x from the widest node of each column
    const colX: number[] = []
    let x = origin.x
    for (let d = 0; d < cols.length; d++) { colX[d] = x; x += Math.max(0, ...cols[d].map(u => size(u).w)) + colGap }
    // 4. rows: at the first placed predecessor's port height when free, else below the column's last node
    let bottom = top
    for (let d = 0; d < cols.length; d++) {
      let free = top
      for (const u of cols[d]) {
        const p = (preds.get(u) ?? []).filter(e => pos[e.from]).sort((a, b) => rank.get(a.from)! - rank.get(b.from)! || a.port - b.port)[0]
        const want = p ? pos[p.from].y + portY(p.from, p.port) - inputY : top
        const y = Math.max(want, free)
        pos[u] = { x: colX[d], y }
        free = y + size(u).h + rowGap
        bottom = Math.max(bottom, free)
      }
    }
    top = bottom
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
