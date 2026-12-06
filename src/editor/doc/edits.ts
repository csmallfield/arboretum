/*
 * editor/doc/edits.ts — every editing operation of the editor, over a
 * ProjectDoc, each ONE call to doc.apply (one undo step).
 *
 * The format work is the library's (bdf4: ports, nodekit, refactor,
 * quickfix, paths); this module adds what only an editor knows — where a
 * new node goes on the canvas, which positions the canvas shows but the
 * layout file does not hold yet (they are written with the edit so nothing
 * jumps, graph.ts `virtual`), and which uids are taken in the open project —
 * and turns each operation into a set of file changes. No React here: the
 * store binds these to the open document (store/editActions.ts) and the
 * tests drive them on a ProjectDoc directly.
 *
 * Node members are addressed by node uid plus a member path inside the node
 * (`variants[0].text`), so an edit never depends on the node's index.
 */

import {
  copyNodes as libCopy, deleteConversation, extractConversation, deleteNodes as libDelete, duplicateConversation, firstOpenPort, getAt, isIdent,
  moveRow as libMoveRow, newConversation, newNode, pasteNodes as libPaste, portsOf, QUICK_FIX_CODES, quickFixes, renameConversation, renameEntry,
  newUid, renameParam, renameRole, setAt, setPort,
  type ConversationFile, type ConversationKind, type Diagnostic, type Fragment, type LayoutFile, type Node, type NodeType, type Position,
  type RefactorResult, type Scenario, type UidKind,
} from '@/bdf4'
import { buildGraph, estimatedSize } from '../graph/graph'
import { boundsOf, findFreeOffset, findFreePosition, type Box } from '../graph/placement'
import { INPUT_Y } from '../graph/shapes'
import { emptyLayout, layoutPathOf } from './ops'
import type { FileChange, ProjectDoc } from './ProjectDoc'

export interface EditResult {
  ok: boolean
  /** what the author should be told (references cleared, refused because …) */
  message?: string
  report?: string[]
  /** uids created (nodes, scenarios, backdrops) */
  created?: string[]
}

const GAP_X = 90
const STEP_Y = 40

/** A uid generator that skips every uid the open project uses (looked up in the index, not copied: O(1) per uid). */
export function uidsFor(doc: ProjectDoc): (k: UidKind) => string {
  const ix = doc.project.index
  const mine = new Set<string>()
  const taken = (u: string) => mine.has(u) || ix.nodeByUid.has(u) || ix.lineByUid.has(u) || ix.rowByUid.has(u) || ix.scenarioByUid.has(u) || ix.conversationByUid.has(u)
  return kind => {
    for (;;) {
      const u = newUid(kind)
      if (!taken(u)) { mine.add(u); return u }
    }
  }
}

/** The conversation's path, its current file value and its layout value. */
function target(doc: ProjectDoc, address: string) {
  const conv = doc.project.index.conversationByAddress.get(address)
  if (!conv) return null
  const file = doc.value<ConversationFile>(conv.path)
  if (!file || !Array.isArray(file.nodes)) return null
  const lp = layoutPathOf(conv.path)
  return { conv, path: conv.path, file, lp, layout: doc.value<LayoutFile>(lp) }
}

/** Every position the canvas shows that the layout file does not hold (written along with an edit so nothing moves). */
function virtualPositions(file: ConversationFile, layout: LayoutFile | undefined): Record<string, Position> {
  const g = buildGraph(file, layout)
  const out: Record<string, Position> = {}
  for (const n of g.nodes) if (n.virtual) out[n.uid] = { x: n.x, y: n.y }
  return out
}

function withPositions(file: ConversationFile, layout: LayoutFile | undefined, moves: Record<string, Position>): LayoutFile {
  const l = layout ?? emptyLayout()
  const positions = { ...virtualPositions(file, layout), ...l.positions }
  for (const [u, p] of Object.entries(moves)) positions[u] = { x: Math.round(p.x), y: Math.round(p.y) }
  return { ...l, positions }
}

/** Replace one node of the file (by uid) through `f`. */
function mapNode(file: ConversationFile, uid: string, f: (n: Node) => Node): ConversationFile {
  return { ...file, nodes: file.nodes.map(n => (n.uid === uid ? f(n) : n)) }
}

function apply(doc: ProjectDoc, changes: Record<string, unknown | null>, label: string, coalesce?: string): boolean {
  const list: FileChange[] = Object.entries(changes).map(([path, value]) => ({ path, value }))
  return doc.apply(list, label, coalesce ? { coalesce } : {}) !== null
}

function fromRefactor(doc: ProjectDoc, r: RefactorResult, label: string): EditResult {
  if (!r.ok) return { ok: false, message: r.error, report: r.report }
  apply(doc, r.changes, label)
  return { ok: true, report: r.report }
}

const files = (doc: ProjectDoc): Record<string, unknown> => Object.fromEntries(doc.paths().map(p => [p, doc.value(p)]))

// ───────────────────────── placement ─────────────────────────

/** The boxes of the nodes the canvas shows (estimated heights: what placement and culling use), but those in `except`. */
function shownBoxes(file: ConversationFile, layout: LayoutFile | undefined, except?: ReadonlySet<string>): Box[] {
  return buildGraph(file, layout).nodes.filter(n => !except?.has(n.uid)).map(n => ({ x: n.x, y: n.y, w: n.shape.w, h: n.estH }))
}

/** A free spot for a node of width `w` at `at`, moving down until it overlaps nothing (graph/placement.ts). */
function freeSpot(file: ConversationFile, layout: LayoutFile | undefined, at: Position, w: number, h = 120): Position {
  return findFreePosition(shownBoxes(file, layout), at, w, h, { search: 'down', step: STEP_Y })
}

/** Where a node created after port `portId` of node `from` goes: to its right, its input level with the port. */
export function placeAfter(doc: ProjectDoc, address: string, from: string, portId?: string): Position | null {
  const t = target(doc, address)
  if (!t) return null
  const g = buildGraph(t.file, t.layout)
  const src = g.byUid.get(from)
  if (!src) return null
  const port = src.shape.ports.find(p => p.id === portId) ?? src.shape.ports[0]
  return freeSpot(t.file, t.layout, { x: src.x + src.shape.w + GAP_X, y: src.y + (port?.y ?? INPUT_Y) - INPUT_Y }, 300)
}

// ───────────────────────── nodes ─────────────────────────

/** The model outcomes a Check node's ports follow. */
export function modelOutcomes(doc: ProjectDoc, node: Node): string[] | undefined {
  return node.type === 'check' ? doc.project.schema.checkModels.get(node.model)?.decl.outcomes : undefined
}

/**
 * Create a node of `type` at `at` (or, with `connect`, beside that output and wired from it). With
 * `connect.port` omitted, the source's first open port is used. One undo step. Returns the new uid.
 */
export function createNode(doc: ProjectDoc, address: string, type: NodeType, at: Position | null, connect?: { from: string; port?: string }, init?: (n: Node) => Node): EditResult {
  const t = target(doc, address)
  if (!t) return { ok: false, message: `no conversation ${address}` }
  const gen = uidsFor(doc)
  let node = newNode(type, doc.project, t.file, gen)
  if (init) node = init(node)
  let file: ConversationFile = { ...t.file, nodes: [...t.file.nodes, node] }
  let pos = at
  if (connect) {
    const src = t.file.nodes.find(n => n.uid === connect.from)
    const port = src && (connect.port ? portsOf(src, modelOutcomes(doc, src)).find(p => p.id === connect.port) : firstOpenPort(src, modelOutcomes(doc, src)))
    if (src && port) {
      file = mapNode(file, src.uid, n => setPort(n, port.id, node.uid))
      pos ??= placeAfter(doc, address, src.uid, port.id)
    }
  }
  // a wired node keeps the place it was given (beside its source, or exactly where a wire was dropped);
  // an unwired one (the palette, the canvas centre) moves to the nearest free spot, so it never covers a node
  const layout = withPositions(t.file, t.layout, { [node.uid]: connect && pos ? pos : freeSpot(t.file, t.layout, pos ?? { x: 0, y: 0 }, 300) })
  apply(doc, { [t.path]: file, [t.lp]: layout }, connect ? `Add ${type} after ${connect.from}` : `Add ${type}`)
  return { ok: true, created: [node.uid] }
}

/** Route port `portId` of node `from` to `to` (undefined clears it). */
export function connect(doc: ProjectDoc, address: string, from: string, portId: string, to: string | undefined): EditResult {
  const t = target(doc, address)
  if (!t) return { ok: false }
  const src = t.file.nodes.find(n => n.uid === from)
  if (!src) return { ok: false }
  const next = setPort(src, portId, to)
  if (next === src) return { ok: false }
  apply(doc, { [t.path]: mapNode(t.file, from, () => next) }, to ? 'Connect' : 'Disconnect')
  return { ok: true }
}

/**
 * Insert a node of `type` on the wire leaving port `portId` of `from`: source → new node → old target,
 * one undo step. The node goes between them, level with the port; when the target is too close on the
 * right, the target and what follows it (to its right) are pushed right by exactly the room needed
 * (with any backdrop whose nodes all moved); whatever else is in the way, the node moves down to a
 * free spot.
 */
export function insertOnWire(doc: ProjectDoc, address: string, from: string, portId: string, type: NodeType): EditResult {
  const t = target(doc, address)
  if (!t) return { ok: false }
  const src = t.file.nodes.find(n => n.uid === from)
  const port = src && portsOf(src, modelOutcomes(doc, src)).find(p => p.id === portId)
  const old = port?.target
  if (!src || !port || !old) return { ok: false, message: 'the wire leads nowhere' }
  const node = newNode(type, doc.project, t.file, uidsFor(doc))
  const out = firstOpenPort(node, modelOutcomes(doc, node))
  const wired = out ? setPort(node, out.id, old) : node
  const file: ConversationFile = { ...t.file, nodes: [...t.file.nodes.map(n => (n.uid === from ? setPort(n, port.id, node.uid) : n)), wired] }

  const g = buildGraph(t.file, t.layout)
  const s = g.byUid.get(from)!, tgt = g.byUid.get(old)
  const size = estimatedSize(wired, false)
  const portY = s.shape.ports.find(p => p.id === port.id)?.y ?? INPUT_Y
  const want = { x: s.x + s.shape.w + GAP_X, y: s.y + portY - INPUT_Y }
  const moves: Record<string, Position> = {}
  if (tgt && tgt.x > s.x && tgt.x < want.x + size.w + GAP_X) {
    // no room: push the target, and every node it leads to that is not left of it, right by the shortfall
    const push = want.x + size.w + GAP_X - tgt.x
    const local = new Set(t.file.nodes.map(n => n.uid))
    const seen = new Set<string>([old])
    for (const queue = [old]; queue.length;) {
      const u = queue.pop()!
      const n = g.byUid.get(u)
      if (!n) continue
      for (const p of portsOf(n.node, modelOutcomes(doc, n.node))) {
        if (p.target && local.has(p.target) && !seen.has(p.target) && p.target !== from && (g.byUid.get(p.target)?.x ?? -Infinity) >= tgt.x) { seen.add(p.target); queue.push(p.target) }
      }
    }
    for (const u of seen) { const n = g.byUid.get(u)!; moves[u] = { x: n.x + push, y: n.y } }
  }
  const taken = g.nodes.map(n => ({ x: moves[n.uid]?.x ?? n.x, y: n.y, w: n.shape.w, h: n.estH }))
  const at = findFreePosition(taken, want, size.w, size.h, { search: 'down', step: STEP_Y })
  let layout = withPositions(t.file, t.layout, { ...moves, [node.uid]: at })
  // a backdrop whose nodes all moved goes with them
  const shift = Object.keys(moves).length ? moves[old].x - tgt!.x : 0
  if (shift && layout.backdrops?.length) {
    const inside = (b: Box) => g.nodes.filter(n => n.x + n.shape.w / 2 >= b.x && n.x + n.shape.w / 2 <= b.x + b.w && n.y + 20 >= b.y && n.y + 20 <= b.y + b.h).map(n => n.uid)
    layout = { ...layout, backdrops: layout.backdrops.map(b => { const ins = inside(b); return ins.length && ins.every(u => moves[u]) ? { ...b, x: b.x + shift } : b }) }
  }
  apply(doc, { [t.path]: file, [t.lp]: layout }, `Insert ${type} on the wire`)
  return { ok: true, created: [node.uid], report: Object.keys(moves).length ? [`moved ${Object.keys(moves).length} node${Object.keys(moves).length === 1 ? '' : 's'} right to make room`] : undefined }
}

/** Set (or, with undefined, remove) a member of a node by its path inside the node. `coalesce` folds typing into one step. */
export function setNodeMember(doc: ProjectDoc, address: string, uid: string, member: string, value: unknown, label = 'Edit', coalesce?: string): EditResult {
  const t = target(doc, address)
  if (!t) return { ok: false }
  const i = t.file.nodes.findIndex(n => n.uid === uid)
  if (i < 0) return { ok: false }
  const next = setAt(t.file, `nodes[${i}]${member ? (member.startsWith('[') ? member : `.${member}`) : ''}`, value)
  return { ok: apply(doc, { [t.path]: next }, label, coalesce) }
}

/** Replace a whole node (a structural edit the inspector composes, e.g. a model change that remaps outcomes). */
export function replaceNode(doc: ProjectDoc, address: string, uid: string, f: (n: Node) => Node, label: string): EditResult {
  const t = target(doc, address)
  if (!t) return { ok: false }
  return { ok: apply(doc, { [t.path]: mapNode(t.file, uid, f) }, label) }
}

/** Set a member of the conversation file itself (title, kind, dispatch.when, roles…). */
export function setConversationMember(doc: ProjectDoc, address: string, member: string, value: unknown, label = 'Edit conversation', coalesce?: string): EditResult {
  const t = target(doc, address)
  if (!t) return { ok: false }
  return { ok: apply(doc, { [t.path]: setAt(t.file, member, value) }, label, coalesce) }
}

/** Move a row of a list inside a node (options, cases, variants, do — or an option's do) from one index to another. */
export function moveNodeRow(doc: ProjectDoc, address: string, uid: string, list: string, from: number, to: number): EditResult {
  const t = target(doc, address)
  if (!t) return { ok: false }
  const i = t.file.nodes.findIndex(n => n.uid === uid)
  const path = `nodes[${i}].${list}`
  const rows = getAt(t.file, path)
  if (i < 0 || !Array.isArray(rows) || to < 0 || to >= rows.length || from === to) return { ok: false }
  return { ok: apply(doc, { [t.path]: setAt(t.file, path, libMoveRow(rows, from, to)) }, 'Reorder') }
}

/** Delete nodes; inbound references are cleared and reported. */
export function deleteNodes(doc: ProjectDoc, address: string, uids: readonly string[]): EditResult {
  if (!uids.length) return { ok: false }
  const r = libDelete(doc.project, files(doc), address, uids)
  return fromRefactor(doc, r, uids.length === 1 ? 'Delete node' : `Delete ${uids.length} nodes`)
}

/** A fragment of the given nodes, with the positions the canvas shows. */
export function copyNodes(doc: ProjectDoc, address: string, uids: readonly string[]): Fragment | null {
  const t = target(doc, address)
  if (!t) return null
  const g = buildGraph(t.file, t.layout)
  const shown = Object.fromEntries(g.nodes.map(n => [n.uid, { x: n.x, y: n.y }]))
  return libCopy(doc.project, files(doc), address, uids, shown)
}

/**
 * Paste a fragment with its top-left at `at` — or, when that would cover nodes already there, at the
 * nearest offset where none of the pasted nodes overlaps anything; returns the new node uids.
 */
export function pasteNodes(doc: ProjectDoc, address: string, fragment: Fragment, at: Position): EditResult {
  const t = target(doc, address)
  if (!t) return { ok: false }
  const group = fragment.nodes.map(n => { const p = fragment.positions[n.uid] ?? { x: 0, y: 0 }; const sz = estimatedSize(n, false); return { x: at.x + p.x, y: at.y + p.y, w: sz.w, h: sz.h } })
  const off = findFreeOffset(shownBoxes(t.file, t.layout), group, { search: 'near' })
  const r = libPaste(doc.project, files(doc), address, fragment, { x: at.x + off.x, y: at.y + off.y }, uidsFor(doc))
  if (!r.ok) return { ok: false, message: r.error }
  // the canvas must not move: write the positions it shows for nodes not yet placed
  const lp = t.lp
  const pasted = r.changes[lp] as LayoutFile
  r.changes[lp] = { ...pasted, positions: { ...virtualPositions(t.file, t.layout), ...pasted.positions } }
  apply(doc, r.changes, fragment.nodes.length === 1 ? 'Paste node' : `Paste ${fragment.nodes.length} nodes`)
  return { ok: true, report: r.report, created: [...(r.uids?.values() ?? [])].filter(u => u.startsWith('n_')) }
}

/** Duplicate nodes beside themselves (copy + paste offset by 40, 40). */
export function duplicateNodes(doc: ProjectDoc, address: string, uids: readonly string[]): EditResult {
  const frag = copyNodes(doc, address, uids)
  const t = target(doc, address)
  if (!frag || !t) return { ok: false }
  const g = buildGraph(t.file, t.layout)
  const xs = uids.map(u => g.byUid.get(u)).filter(Boolean)
  const at = { x: Math.min(...xs.map(n => n!.x)) + 40, y: Math.min(...xs.map(n => n!.y)) + 40 }
  return pasteNodes(doc, address, frag, at)
}

// ───────────────────────── entries ─────────────────────────

export function addEntry(doc: ProjectDoc, address: string, name: string, uid: string): EditResult {
  const t = target(doc, address)
  if (!t) return { ok: false }
  if (!isIdent(name)) return { ok: false, message: `"${name}" is not a valid entry name` }
  if (Object.hasOwn(t.file.entries, name)) return { ok: false, message: `entry "${name}" already exists` }
  return { ok: apply(doc, { [t.path]: setAt(t.file, `entries.${name}`, uid) }, `Add entry ${name}`) }
}

export function removeEntry(doc: ProjectDoc, address: string, name: string): EditResult {
  const t = target(doc, address)
  if (!t) return { ok: false }
  if (name === 'start') return { ok: false, message: 'the start entry cannot be removed' }
  let next = setAt(t.file, `entries.${name}`, undefined)
  if (next.on_resume === name) next = setAt(next, 'on_resume', undefined)
  return { ok: apply(doc, { [t.path]: next }, `Remove entry ${name}`) }
}

/** Point an entry at another node (dragging an entry marker). */
export function moveEntry(doc: ProjectDoc, address: string, name: string, uid: string): EditResult {
  const t = target(doc, address)
  if (!t || !Object.hasOwn(t.file.entries, name)) return { ok: false }
  return { ok: apply(doc, { [t.path]: setAt(t.file, `entries.${name}`, uid) }, `Move entry ${name}`) }
}

export function renameEntryEdit(doc: ProjectDoc, address: string, from: string, to: string): EditResult {
  return fromRefactor(doc, renameEntry(doc.project, files(doc), address, from, to), `Rename entry ${from} → ${to}`)
}

export function renameRoleEdit(doc: ProjectDoc, address: string, from: string, to: string): EditResult {
  return fromRefactor(doc, renameRole(doc.project, files(doc), address, from, to), `Rename role ${from} → ${to}`)
}

export function renameParamEdit(doc: ProjectDoc, address: string, from: string, to: string): EditResult {
  return fromRefactor(doc, renameParam(doc.project, files(doc), address, from, to), `Rename param ${from} → ${to}`)
}

// ───────────────────────── conversations ─────────────────────────

export function createConversation(doc: ProjectDoc, address: string, kind: ConversationKind, title?: string): EditResult {
  const r = newConversation(doc.project, files(doc), address, { kind, title }, uidsFor(doc))
  return fromRefactor(doc, r, `New conversation ${address}`)
}

export function moveConversation(doc: ProjectDoc, from: string, to: string): EditResult {
  return fromRefactor(doc, renameConversation(doc.project, files(doc), from, to), `Move ${from} → ${to}`)
}

export function copyConversation(doc: ProjectDoc, from: string, to: string): EditResult {
  return fromRefactor(doc, duplicateConversation(doc.project, files(doc), from, to, uidsFor(doc)), `Duplicate ${from}`)
}

/**
 * Extract nodes into a new conversation that this one calls (bdf4 extract.ts). The Call left behind
 * sits where the extracted nodes' bounding box was (its top-left), moved to the nearest spot that
 * overlaps none of the nodes that stay; the positions the canvas showed for the rest are written too.
 */
export function extract(doc: ProjectDoc, address: string, uids: readonly string[], to: string, kind: ConversationKind, title?: string): EditResult {
  const t = target(doc, address)
  const r = extractConversation(doc.project, files(doc), address, uids, to, { kind, title }, uidsFor(doc))
  if (t && r.ok) {
    const set = new Set(uids)
    const g = buildGraph(t.file, t.layout)
    const box = boundsOf(g.nodes.filter(n => set.has(n.uid)).map(n => ({ x: n.x, y: n.y, w: n.shape.w, h: n.estH })))
    const next = r.changes[t.path] as ConversationFile
    const call = next.nodes.find(n => n.type === 'call' && n.target === to && !t.file.nodes.some(m => m.uid === n.uid))
    const lp = (r.changes[t.lp] ?? null) as LayoutFile | null
    if (box && call && lp) {
      const sz = estimatedSize(call, false)
      const at = findFreePosition(shownBoxes(t.file, t.layout, set), { x: box.x, y: box.y }, sz.w, sz.h, { search: 'near' })
      const shown: Record<string, Position> = {}
      for (const n of g.nodes) if (n.virtual && !set.has(n.uid)) shown[n.uid] = { x: n.x, y: n.y }
      r.changes[t.lp] = { ...lp, positions: { ...shown, ...lp.positions, [call.uid]: at } }
    }
  }
  return fromRefactor(doc, r, `Extract to ${to}`)
}

export function removeConversation(doc: ProjectDoc, address: string, force = false): EditResult {
  return fromRefactor(doc, deleteConversation(doc.project, files(doc), address, force), `Delete ${address}`)
}

// ───────────────────────── board: backdrops, notes ─────────────────────────

export function addBackdrop(doc: ProjectDoc, address: string, rect: { x: number; y: number; w: number; h: number }, title = 'Group', color = 'slate'): EditResult {
  const t = target(doc, address)
  if (!t) return { ok: false }
  const uid = uidsFor(doc)('b')
  const l = t.layout ?? emptyLayout()
  const b = { uid, title, x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h), color }
  return { ok: apply(doc, { [t.lp]: { ...l, backdrops: [...(l.backdrops ?? []), b] } }, 'Add backdrop'), created: [uid] }
}

export function addNote(doc: ProjectDoc, address: string, at: Position, text = 'Note'): EditResult {
  const t = target(doc, address)
  if (!t) return { ok: false }
  const uid = uidsFor(doc)('b')
  const l = t.layout ?? emptyLayout()
  return { ok: apply(doc, { [t.lp]: { ...l, notes: [...(l.notes ?? []), { uid, text, x: Math.round(at.x), y: Math.round(at.y) }] } }, 'Add note'), created: [uid] }
}

/** Set a member of a backdrop or note (by uid) — title, text, color, a rectangle. */
export function setBoardItem(doc: ProjectDoc, address: string, uid: string, patch: Record<string, unknown>, label = 'Edit', coalesce?: string): EditResult {
  const t = target(doc, address)
  if (!t?.layout) return { ok: false }
  const upd = <T extends { uid: string }>(list: T[] | undefined) => list?.map(x => {
    if (x.uid !== uid) return x
    const out: Record<string, unknown> = { ...x }
    for (const [k, v] of Object.entries(patch)) { if (v === undefined || v === '') delete out[k]; else out[k] = typeof v === 'number' ? Math.round(v) : v }
    return out as unknown as T
  })
  const l = t.layout
  return { ok: apply(doc, { [t.lp]: { ...l, ...(l.backdrops ? { backdrops: upd(l.backdrops) } : {}), ...(l.notes ? { notes: upd(l.notes) } : {}) } }, label, coalesce) }
}

export function removeBoardItems(doc: ProjectDoc, address: string, uids: readonly string[]): EditResult {
  const t = target(doc, address)
  if (!t?.layout) return { ok: false }
  const gone = new Set(uids)
  const l = t.layout
  const backdrops = l.backdrops?.filter(b => !gone.has(b.uid))
  const notes = l.notes?.filter(n => !gone.has(n.uid))
  return { ok: apply(doc, { [t.lp]: { ...l, ...(backdrops ? { backdrops } : {}), ...(notes ? { notes } : {}) } }, 'Delete') }
}

// ───────────────────────── scenarios ─────────────────────────

export function addScenario(doc: ProjectDoc, address: string, at: Position, start?: string): EditResult {
  const t = target(doc, address)
  if (!t) return { ok: false }
  const uid = uidsFor(doc)('s')
  const l = t.layout ?? emptyLayout()
  const partner = t.file.partner && [...doc.project.entities.entries].find(([, e]) => `ref:${e.decl.type}` === t.file.partner)?.[0]
  const s: Scenario = { uid, title: 'New scenario', ...(start ? { start } : {}), ...(partner ? { partner } : {}) }
  const layout = withPositions(t.file, t.layout, {})
  return { ok: apply(doc, { [t.lp]: { ...layout, scenarios: [...(l.scenarios ?? []), s], positions: { ...layout.positions, [uid]: { x: Math.round(at.x), y: Math.round(at.y) } } } }, 'Add scenario'), created: [uid] }
}

/** Set a member of a scenario by its path inside the scenario (undefined removes it). */
export function setScenarioMember(doc: ProjectDoc, address: string, uid: string, member: string, value: unknown, label = 'Edit scenario', coalesce?: string): EditResult {
  const t = target(doc, address)
  const i = t?.layout?.scenarios?.findIndex(s => s.uid === uid) ?? -1
  if (!t?.layout || i < 0) return { ok: false }
  return { ok: apply(doc, { [t.lp]: setAt(t.layout, `scenarios[${i}].${member}`, value) }, label, coalesce) }
}

export function removeScenarios(doc: ProjectDoc, address: string, uids: readonly string[]): EditResult {
  const t = target(doc, address)
  if (!t?.layout?.scenarios) return { ok: false }
  const gone = new Set(uids)
  const positions = Object.fromEntries(Object.entries(t.layout.positions ?? {}).filter(([u]) => !gone.has(u)))
  return { ok: apply(doc, { [t.lp]: { ...t.layout, positions, scenarios: t.layout.scenarios.filter(s => !gone.has(s.uid)) } }, 'Delete scenario') }
}

// ───────────────────────── quick fixes ─────────────────────────

/** The quick fixes of a diagnostic, each placed on the canvas beside its source. */
export function fixesFor(doc: ProjectDoc, d: Diagnostic) {
  if (!QUICK_FIX_CODES.has(d.code)) return []
  const address = doc.project.conversations.find(c => c.path === d.file || c.layoutPath === d.file)?.address
  return quickFixes(doc.project, files(doc), d, {
    gen: uidsFor(doc),
    place: (from, portPath) => (address ? placeAfter(doc, address, from, portIdOf(doc, address, from, portPath)) ?? undefined : undefined),
  })
}

/** The port id of a node's routing member path (`options.2.next` → option:<uid>). */
function portIdOf(doc: ProjectDoc, address: string, uid: string, portPath: string): string | undefined {
  const node = doc.project.index.conversationByAddress.get(address)?.file.nodes.find(n => n.uid === uid)
  if (!node) return undefined
  const norm = portPath.replace(/\.(\d+)\./g, '[$1].').replace(/\.(\d+)$/, '[$1]')
  return portsOf(node, modelOutcomes(doc, node)).find(p => p.path === norm || norm.startsWith(p.path.replace(/\.next$/, '')))?.id
}

export function applyFix(doc: ProjectDoc, d: Diagnostic, index = 0): EditResult {
  const fix = fixesFor(doc, d)[index]
  if (!fix) return { ok: false }
  apply(doc, fix.changes, fix.label)
  return { ok: true, created: fix.created ? [fix.created] : [] }
}
