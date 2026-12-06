/*
 * editor/graph/graph.ts — one conversation as a canvas graph.
 *
 * buildGraph() turns a conversation file and its layout file into what the
 * canvas draws: every node with its shape (ports at fixed offsets,
 * shapes.ts) and position, the wires between local nodes (from each port's
 * route), the scenario nodes and their wires to where they start, and the
 * layout's backdrops and notes.
 *
 * Positions come from the layout file. Nodes it does not place are given a
 * position by the library's placeMissing() — beside their predecessors,
 * never overlapping — and marked `virtual`: they are shown there but not
 * written until the author moves something (then every virtual position is
 * written with the move, so nothing jumps; see canvasActions.ts) or runs
 * auto-layout. Virtual placement uses estimated sizes only, so it does not
 * shift when nodes are measured.
 *
 * The result is cached per (conversation file, layout file) object pair:
 * files are immutable values (ProjectDoc), so identity is enough.
 */

import { backEdges, placeMissing, type ConversationFile, type LayoutFile, type Node, type Position, type Scenario } from '@/bdf4'
import { estimateHeight, geometryVersion, INPUT_Y, nodeShape, nodeWidth, type NodeShape } from './shapes'

export interface GraphNode {
  uid: string
  node: Node
  shape: NodeShape
  collapsed: boolean
  x: number
  y: number
  /** estimated height (the rendered node may be taller or shorter) */
  estH: number
  /** placed by the editor, not stored in the layout file */
  virtual: boolean
}

export interface GraphEdge {
  /** `${from}>${portId}` */
  id: string
  from: string
  portId: string
  /** port offset from the source node's top */
  portY: number
  to: string
  /** what the wire is: the option's text, the case's condition, the outcome */
  label: string
  kind: string
  /** returns to an ancestor in flow order (bdf4 backEdges): a hub branch looping to its Choice */
  back: boolean
}

export interface GraphScenario {
  scenario: Scenario
  index: number
  x: number
  y: number
  virtual: boolean
  /** the node it starts at, when it is on this canvas */
  start?: string
}

export const SCENARIO_W = 230
export const SCENARIO_H = 64

export interface ConversationGraph {
  nodes: GraphNode[]
  byUid: Map<string, GraphNode>
  edges: GraphEdge[]
  scenarios: GraphScenario[]
  /** uid → the entries naming it */
  entriesAt: Map<string, string[]>
}

/** A short label for a node a return stub points at: "menu" for a Choice, else the start of its text or its type. */
export function shortLabel(node: Node): string {
  if (node.type === 'choice') return 'menu'
  const text = node.type === 'line' ? node.variants[0]?.text : undefined
  if (text) return text.length > 18 ? `${text.slice(0, 16).trimEnd()}…` : text
  return node.type
}

const cache = new WeakMap<ConversationFile, WeakMap<object, { g: ConversationGraph; v: number }>>()
const NO_LAYOUT = {}

export function buildGraph(conv: ConversationFile, layout: LayoutFile | undefined): ConversationGraph {
  let inner = cache.get(conv)
  if (!inner) { inner = new WeakMap(); cache.set(conv, inner) }
  const key = layout ?? NO_LAYOUT
  const hit = inner.get(key)
  if (hit && hit.v === geometryVersion()) return hit.g
  const g = compute(conv, layout)
  inner.set(key, { g, v: geometryVersion() })
  return g
}

/** The estimated size of a node (what virtual placement and culling use). */
export function estimatedSize(node: Node, collapsed: boolean): { w: number; h: number } {
  return { w: nodeWidth(node), h: estimateHeight(node, collapsed) }
}

function compute(conv: ConversationFile, layout: LayoutFile | undefined): ConversationGraph {
  const local = new Set(conv.nodes.map(n => n.uid))
  const collapsed = new Set(layout?.collapsed ?? [])
  const stored = layout?.positions ?? {}
  const placed: Record<string, Position> = {}
  for (const n of conv.nodes) if (stored[n.uid]) placed[n.uid] = stored[n.uid]
  const byNode = new Map(conv.nodes.map(n => [n.uid, n]))
  const sizeOf = (uid: string) => estimatedSize(byNode.get(uid)!, collapsed.has(uid))
  const shapes = new Map(conv.nodes.map(n => [n.uid, nodeShape(n, collapsed.has(n.uid), local)]))
  const portY = (uid: string, route: number) => shapes.get(uid)!.ports.find(p => p.route === route)?.y ?? INPUT_Y
  const added = placeMissing(conv, placed, sizeOf, { portY, inputY: INPUT_Y })

  const nodes: GraphNode[] = conv.nodes.map(n => {
    const p = placed[n.uid] ?? added[n.uid] ?? { x: 0, y: 0 }
    return { uid: n.uid, node: n, shape: shapes.get(n.uid)!, collapsed: collapsed.has(n.uid), x: p.x, y: p.y, estH: estimateHeight(n, collapsed.has(n.uid)), virtual: !placed[n.uid] }
  })
  const byUid = new Map(nodes.map(n => [n.uid, n]))
  const back = new Set(backEdges(conv).map(e => `${e.from}>${e.route}`))
  const edges: GraphEdge[] = []
  for (const n of nodes) for (const p of n.shape.ports) if (p.target) edges.push({ id: `${n.uid}>${p.id}`, from: n.uid, portId: p.id, portY: p.y, to: p.target, label: p.label, kind: p.kind, back: back.has(`${n.uid}>${p.route}`) })

  const scenarios: GraphScenario[] = (layout?.scenarios ?? []).map((s, index) => {
    const start = s.start ?? conv.entries.start
    const at = byUid.get(start)
    const pos = stored[s.uid] ?? (at ? { x: at.x - SCENARIO_W - 60, y: at.y - SCENARIO_H - 30 - index * (SCENARIO_H + 16) } : { x: -SCENARIO_W - 60, y: index * (SCENARIO_H + 16) })
    return { scenario: s, index, x: pos.x, y: pos.y, virtual: !stored[s.uid], ...(at ? { start } : {}) }
  })
  const entriesAt = new Map<string, string[]>()
  for (const [name, uid] of Object.entries(conv.entries).sort(([a], [b]) => (a === 'start' ? -1 : b === 'start' ? 1 : a < b ? -1 : 1))) {
    entriesAt.set(uid, [...(entriesAt.get(uid) ?? []), name])
  }
  return { nodes, byUid, edges, scenarios, entriesAt }
}
