/*
 * store/editActions.ts — editing operations bound to the open document and
 * the view: what the canvas, the inspector, the keyboard and menus call.
 *
 * Each operation is one call into editor/doc/edits.ts (one undo step); this
 * layer adds what the view needs around it — the selection follows the edit
 * (a created node is selected, a deleted one is not), a delete or paste
 * says what it cleared in a toast with Undo, a created Call or Jump asks the
 * inspector to open its target picker — and the clipboard (an in-memory
 * fragment, mirrored to the system clipboard as JSON so it survives a tab).
 */

import { moveItems } from './canvasActions'
import { portsOf, retargetNode, type Fragment, type NodeType, type Position } from '@/bdf4'
import * as E from '@/editor/doc/edits'
import { buildGraph } from '@/editor/graph/graph'
import { screenToWorld } from '@/lib/viewportMath'
import { useProjectStore } from './projectStore'
import { ask, confirmDialog } from './dialogStore'
import { toast } from './toastStore'
import { useViewStore, type PortRef } from './viewStore'

const doc = () => useProjectStore.getState().doc
const view = () => useViewStore.getState()

let clipboard: Fragment | null = null

/** Run an edit on the open doc; report a refusal. */
function run<T extends E.EditResult>(f: (d: NonNullable<ReturnType<typeof doc>>) => T): T | null {
  const d = doc()
  if (!d) return null
  const r = f(d)
  if (!r.ok && r.message) toast.warning(r.message)
  return r
}

/** Tell the author what an edit left behind, with Undo. */
function reportWithUndo(message: string, report: string[] | undefined) {
  toast.action(message, { label: 'Undo', run: () => useProjectStore.getState().undo() }, report?.length ? report : undefined)
}

/** The centre of the canvas in world coordinates (where keyboard-created things go). */
export function canvasCentre(): Position {
  const el = document.querySelector<HTMLElement>('[data-testid="canvas"]')
  const r = el?.getBoundingClientRect()
  return r ? screenToWorld(r.left + r.width / 2, r.top + r.height / 2) : { x: 0, y: 0 }
}

/**
 * Add a node. Auto-connect: an explicit `connect`, else the selected port, else — when exactly one node
 * is selected — that node's first open port. Placed at `at`, or beside the output it is wired from.
 */
export function addNode(type: NodeType, at?: Position | null, connect?: PortRef | null, exactly = false): string | null {
  const v = view()
  const address = v.address
  if (!address) return null
  let from: PortRef | undefined = connect ?? undefined
  if (connect === undefined) {
    const nodes = [...v.selected].filter(u => u.startsWith('n_'))
    if (v.port) from = v.port
    else if (nodes.length === 1) from = { uid: nodes[0], port: '' }
  }
  // wired from a node: placed beside it, unless the author dropped it somewhere exactly
  const pos = from ? (exactly ? at ?? null : null) : (at ?? canvasCentre())
  // a Call or Jump is created only once its target is picked (TargetPrompt), so the file never holds an empty target
  if (type === 'call' || type === 'jump') { v.setPendingTarget({ type, at: pos, ...(from ? { from } : {}) }); return null }
  const r = run(d => E.createNode(d, address, type, pos, from ? { from: from.uid, port: from.port || undefined } : undefined))
  const uid = r?.created?.[0]
  if (!uid) return null
  v.select([uid], { kind: 'node', address, uid })
  v.selectPort(null)
  v.reveal(uid)
  return uid
}

/** Create the pending Call or Jump with its target (a conversation address, or #<uid> for a local Jump). */
export function createWithTarget(target: string): string | null {
  const v = view()
  const p = v.pendingTarget
  const address = v.address
  v.setPendingTarget(null)
  if (!p || !address) return null
  // targeted the library's way: the bindings the target needs filled with placeholders (what its picker judged)
  const r = run(d => E.createNode(d, address, p.type, p.at, p.from ? { from: p.from.uid, port: p.from.port || undefined } : undefined, n => retargetNode(d.project, n, target)))
  const uid = r?.created?.[0]
  if (!uid) return null
  v.select([uid], { kind: 'node', address, uid })
  v.selectPort(null)
  v.reveal(uid)
  return uid
}

/** Extract the selected nodes into a new conversation the open one calls (asks where; explains a refusal). */
export async function extractSelection(): Promise<void> {
  const v = view()
  const d = doc()
  const address = v.address
  const nodes = [...v.selected].filter(u => u.startsWith('n_'))
  if (!d || !address || !nodes.length) return
  const folder = address.split('/').slice(0, -1).join('/')
  const r = await ask({
    title: `Extract ${nodes.length} node${nodes.length === 1 ? '' : 's'} to a conversation`, confirm: 'Extract', testId: 'extract-dialog',
    message: 'The nodes move into a new conversation; a Call takes their place. Params and roles are not carried over.',
    fields: [
      { key: 'address', label: 'address', value: `${folder ? `${folder}/` : ''}${address.split('/').pop()}_part`, validate: a => (/^[A-Za-z0-9_][A-Za-z0-9_-]*(\/[A-Za-z0-9_][A-Za-z0-9_-]*)*$/.test(a) ? (d.project.index.conversationByAddress.has(a) ? 'that conversation exists' : null) : 'letters, digits, _ and -, folders joined by /') },
      { key: 'kind', label: 'kind', options: ['topic', 'scene'] },
      { key: 'title', label: 'title', value: '', mono: false },
    ],
  })
  if (!r) return
  const res = E.extract(d, address, nodes, r.address, r.kind as 'topic' | 'scene', r.title || undefined)
  if (!res.ok) { await confirmDialog({ title: 'Cannot extract this selection', message: res.message, details: res.report, confirm: 'OK', cancel: '' }); return }
  v.clearSelection()
  reportWithUndo(res.report?.[0] ?? 'Extracted', res.report?.slice(1))
}

export function connectPort(from: string, port: string, to: string | undefined) {
  const address = view().address
  if (!address) return
  run(d => E.connect(d, address, from, port, to))
}

/** Delete what is selected: nodes (inbound wires cleared and reported), scenarios, backdrops and notes, or the selected wire. */
export function deleteSelection() {
  const v = view()
  const address = v.address
  if (!address) return
  if (v.wire) {
    const [from, port] = v.wire.split('>')
    connectPort(from, port, undefined)
    v.selectWire(null)
    return
  }
  const ids = [...v.selected]
  const nodes = ids.filter(u => u.startsWith('n_'))
  const scenarios = ids.filter(u => u.startsWith('s_'))
  const board = ids.filter(u => u.startsWith('b_'))
  if (!nodes.length && !scenarios.length && !board.length) return
  const d = doc()
  if (!d) return
  // one undo step for the whole selection
  const report = d.batch(`Delete ${ids.length} item${ids.length === 1 ? '' : 's'}`, () => {
    const r = nodes.length ? E.deleteNodes(d, address, nodes).report ?? [] : []
    if (scenarios.length) E.removeScenarios(d, address, scenarios)
    if (board.length) E.removeBoardItems(d, address, board)
    return r
  })
  v.clearSelection()
  const cleared = report.filter(r => r.startsWith('cleared') || r.startsWith('removed')).length
  reportWithUndo(`Deleted ${ids.length} item${ids.length === 1 ? '' : 's'}${cleared ? ` — ${cleared} reference${cleared === 1 ? '' : 's'} cleared` : ''}`, report)
}

export function copySelection(): boolean {
  const v = view()
  const d = doc()
  const nodes = [...v.selected].filter(u => u.startsWith('n_'))
  if (!d || !v.address || !nodes.length) return false
  clipboard = E.copyNodes(d, v.address, nodes)
  if (clipboard) {
    void navigator.clipboard?.writeText(JSON.stringify(clipboard)).catch(() => undefined)
    toast.info(`Copied ${nodes.length} node${nodes.length === 1 ? '' : 's'}`)
  }
  return !!clipboard
}

export function cutSelection() {
  if (copySelection()) deleteSelection()
}

/** Paste the clipboard (ours, or a fragment on the system clipboard) at `at` (default: the canvas centre). */
export async function paste(at?: Position) {
  const v = view()
  const address = v.address
  if (!address) return
  let frag = clipboard
  try {
    const text = await navigator.clipboard?.readText()
    const parsed = text ? JSON.parse(text) as Fragment : null
    if (parsed?.format === 'bdf-fragment' && Array.isArray(parsed.nodes)) frag = parsed
  } catch { /* not ours, or no permission: use the in-memory copy */ }
  if (!frag) { toast.info('Nothing to paste'); return }
  const r = run(d => E.pasteNodes(d, address, frag!, at ?? canvasCentre()))
  if (r?.created?.length) {
    v.select(r.created, r.created.length === 1 ? { kind: 'node', address, uid: r.created[0] } : undefined)
    if (r.report?.length) toast.info(r.report.join('; '))
  }
}

export function duplicateSelection() {
  const v = view()
  const address = v.address
  const nodes = [...v.selected].filter(u => u.startsWith('n_'))
  if (!address || !nodes.length) return
  const r = run(d => E.duplicateNodes(d, address, nodes))
  if (r?.created?.length) v.select(r.created, r.created.length === 1 ? { kind: 'node', address, uid: r.created[0] } : undefined)
}

export function selectAll() {
  const v = view()
  const d = doc()
  const conv = v.address ? d?.project.index.conversationByAddress.get(v.address) : undefined
  if (!conv) return
  v.select([...conv.file.nodes.map(n => n.uid), ...(conv.layout?.scenarios ?? []).map(s => s.uid)])
}

/** Arrow-key nudge of the selected nodes and scenarios. */
export function nudge(dx: number, dy: number) {
  const v = view()
  const d = doc()
  const conv = v.address ? d?.project.index.conversationByAddress.get(v.address) : undefined
  if (!conv || !v.address) return
  const g = buildGraph(conv.file, conv.layout)
  const moves: Record<string, Position> = {}
  for (const id of v.selected) {
    const n = g.byUid.get(id) ?? g.scenarios.find(s => s.scenario.uid === id)
    if (n) moves[id] = { x: n.x + dx, y: n.y + dy }
  }
  if (Object.keys(moves).length) moveItems(v.address!, moves, 'Nudge')
}

/** Alt+↑/↓: move the selected row (an option or case port) up or down; the selection and its wire follow. */
export function moveSelectedRow(delta: number) {
  const v = view()
  const d = doc()
  if (!v.port || !v.address || !d) return
  const node = d.project.index.nodeByUid.get(v.port.uid)?.node
  if (!node) return
  const p = portsOf(node, E.modelOutcomes(d, node)).find(x => x.id === v.port!.port)
  if (p?.row === undefined || (node.type !== 'choice' && node.type !== 'select')) return
  const list = node.type === 'choice' ? 'options' : 'cases'
  run(dd => E.moveNodeRow(dd, v.address!, node.uid, list, p.row!, p.row! + delta))
}

/** Apply a diagnostic's quick fix and select what it created. */
export function quickFix(dIndex: Parameters<typeof E.applyFix>[1], i = 0) {
  const r = run(d => E.applyFix(d, dIndex, i))
  const v = view()
  if (r?.created?.length && v.address) v.select(r.created, { kind: 'node', address: v.address, uid: r.created[0] })
}

export { E as edits }
