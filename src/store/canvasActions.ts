/*
 * store/canvasActions.ts — canvas gestures as project edits.
 *
 * Each turns a gesture into new layout-file values (editor/doc/ops.ts) and
 * applies them through the project store as ONE undo step. Content files are
 * never touched by these.
 *
 * Moving anything in a conversation whose nodes are partly placed by the
 * editor (graph.ts: `virtual` positions) writes every virtual position along
 * with the move, so the nodes the author did not touch stay exactly where
 * they were shown instead of being re-placed around the moved one.
 */

import { autoLayout, uidGenerator, type ConversationFile, type LayoutFile, type Position, type Scenario } from '@/bdf4'
import { addScenario, layoutPathOf, replaceNodePositions, setBackdrop, setCollapsed, setNotePosition, setPositions } from '@/editor/doc/ops'
import { buildGraph, SCENARIO_H, SCENARIO_W } from '@/editor/graph/graph'
import { sizeOf } from '@/editor/graph/heights'
import { INPUT_Y, nodeShape } from '@/editor/graph/shapes'
import { useProjectStore } from './projectStore'

interface Target {
  convPath: string
  layoutPath: string
  /** the conversation and layout as loaded (structure-checked): what the canvas draws */
  conv: ConversationFile
  shown: LayoutFile | undefined
  /** the layout file's parsed value: what edits start from */
  layout: LayoutFile | undefined
}

function target(address: string): Target | null {
  const doc = useProjectStore.getState().doc
  const loaded = doc?.project.index.conversationByAddress.get(address)
  if (!doc || !loaded) return null
  const layoutPath = layoutPathOf(loaded.path)
  return { convPath: loaded.path, layoutPath, conv: loaded.file, shown: loaded.layout, layout: doc.value<LayoutFile>(layoutPath) }
}

/** Every position the canvas shows but the layout file does not hold yet. */
function virtualPositions(t: Target): Record<string, Position> {
  const g = buildGraph(t.conv, t.shown)
  const out: Record<string, Position> = {}
  for (const n of g.nodes) if (n.virtual) out[n.uid] = { x: n.x, y: n.y }
  for (const s of g.scenarios) if (s.virtual) out[s.scenario.uid] = { x: s.x, y: s.y }
  return out
}

/** Move nodes and scenarios (uid → new top-left). */
export function moveItems(address: string, moves: Record<string, Position>, label = 'Move'): void {
  const t = target(address)
  if (!t || Object.keys(moves).length === 0) return
  const value = setPositions(t.layout, { ...virtualPositions(t), ...moves })
  useProjectStore.getState().apply([{ path: t.layoutPath, value }], label)
}

/** Move or resize a backdrop (by uid); nodes it carried move with it (same step). */
export function moveBackdrop(address: string, uid: string, rect: { x: number; y: number; w: number; h: number }, carried: Record<string, Position> = {}): void {
  const t = target(address)
  if (!t?.layout) return
  let value = setBackdrop(t.layout, uid, rect)
  if (Object.keys(carried).length) value = setPositions(value, { ...virtualPositions(t), ...carried })
  useProjectStore.getState().apply([{ path: t.layoutPath, value }], Object.keys(carried).length ? 'Move group' : 'Resize backdrop')
}

export function moveNote(address: string, uid: string, p: Position): void {
  const t = target(address)
  if (!t?.layout) return
  useProjectStore.getState().apply([{ path: t.layoutPath, value: setNotePosition(t.layout, uid, p) }], 'Move note')
}

export function toggleCollapsed(address: string, uid: string): void {
  const t = target(address)
  if (!t) return
  const on = !(t.layout?.collapsed ?? []).includes(uid)
  useProjectStore.getState().apply([{ path: t.layoutPath, value: setCollapsed(t.layout, uid, on) }], on ? 'Collapse node' : 'Expand node')
}

/**
 * Re-lay-out every node of the conversation left to right (one undo step). Scenarios follow the node
 * they start at; a backdrop is refitted around the nodes it held before (by their centres), so groups
 * stay groups; a backdrop that held none keeps its place.
 */
export function autoLayoutConversation(address: string): void {
  const t = target(address)
  if (!t) return
  const collapsed = new Set(t.layout?.collapsed ?? [])
  const byUid = new Map(t.conv.nodes.map(n => [n.uid, n]))
  const local = new Set(byUid.keys())
  const shapes = new Map(t.conv.nodes.map(n => [n.uid, nodeShape(n, collapsed.has(n.uid), local)]))
  const size = (uid: string) => sizeOf(byUid.get(uid)!, collapsed.has(uid))
  const positions = autoLayout(t.conv, size, {
    portY: (uid, route) => shapes.get(uid)!.ports.find(p => p.route === route)?.y ?? INPUT_Y,
    inputY: INPUT_Y,
  })
  const scenarioUids = new Set((t.layout?.scenarios ?? []).map(s => s.uid))
  const g = buildGraph(t.conv, t.shown)
  // scenarios follow their start node
  const scenarios: Record<string, Position> = {}
  for (const s of g.scenarios) {
    if (!s.start || !positions[s.start]) continue
    scenarios[s.scenario.uid] = { x: positions[s.start].x - SCENARIO_W - 60, y: positions[s.start].y - SCENARIO_H - 30 - s.index * (SCENARIO_H + 16) }
  }
  let value = replaceNodePositions(t.layout, { ...positions, ...scenarios }, uid => scenarioUids.has(uid) && !scenarios[uid])
  // backdrops: refit around the nodes whose centre they held
  if (value.backdrops?.length) {
    const PAD = 36, TITLE = 34
    value = {
      ...value,
      backdrops: value.backdrops.map(b => {
        const held = g.nodes.filter(n => { const s = size(n.uid); const cx = n.x + s.w / 2, cy = n.y + s.h / 2; return cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h })
        if (!held.length) return b
        const rects = held.map(n => ({ ...positions[n.uid], ...size(n.uid) }))
        const x = Math.min(...rects.map(r => r.x)) - PAD, y = Math.min(...rects.map(r => r.y)) - PAD - TITLE
        const r = Math.max(...rects.map(r => r.x + r.w)) + PAD, bt = Math.max(...rects.map(r => r.y + r.h)) + PAD
        return { ...b, x: Math.round(x), y: Math.round(y), w: Math.round(r - x), h: Math.round(bt - y) }
      }),
    }
  }
  useProjectStore.getState().apply([{ path: t.layoutPath, value }], 'Auto-layout')
}

/** Add a scenario to a conversation's layout file (Playtest's "save state as scenario"); returns its uid. */
export function saveScenario(address: string, make: (uid: string) => Scenario): string | null {
  const t = target(address)
  const doc = useProjectStore.getState().doc
  if (!t || !doc) return null
  const taken = new Set([...doc.project.index.scenarioByUid.keys(), ...doc.project.index.nodeByUid.keys()])
  const uid = uidGenerator(undefined, taken)('s')
  const scenario = make(uid)
  const g = buildGraph(t.conv, t.shown)
  const start = g.byUid.get(scenario.start ?? t.conv.entries.start)
  const count = t.layout?.scenarios?.length ?? 0
  const at = start ? { x: start.x - SCENARIO_W - 60, y: start.y + 60 + count * (SCENARIO_H + 16) } : undefined
  useProjectStore.getState().apply([{ path: t.layoutPath, value: addScenario(t.layout, scenario, at) }], 'Save state as scenario')
  return uid
}
