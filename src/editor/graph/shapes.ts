/*
 * editor/graph/shapes.ts — the geometry of a node on the canvas, computed
 * from its data alone.
 *
 * Wires must meet ports exactly, and the edge layer and auto-layout need
 * port positions without measuring the DOM (most nodes of a big
 * conversation are not even rendered). So every output port sits at a fixed
 * offset from the node's top, computed here, and the node components render
 * the rows that carry ports at exactly these heights (Node.module.css uses
 * the same constants, exported as CSS variables by NodeView):
 *
 *   header                         HEADER_H high; single-output nodes (Line,
 *                                  Do, Call, a #jump) put their port here
 *   rows                           ROW_H each, one per Choice option, Select
 *                                  case or Check outcome, ports at their middle;
 *                                  a Check has two info rows first; a Choice
 *                                  ends with its `otherwise` row
 *   body                           free height below (texts, chips) — never
 *                                  moves a port
 *
 * A collapsed node (layout `collapsed`) is just its header, every port on it.
 * The outputs come from the library's routesOf(), in its order, so the
 * canvas never re-derives where a node can go.
 *
 * estimateHeight() guesses the full height from the text (used before a
 * node has been rendered and measured); measured heights, when known,
 * replace it (heights.ts).
 */

import { portsOf, routesOf, type Node, type Route } from '@/bdf4'

export const HEADER_H = 30
export const ROW_H = 24
/** the node's border width: ports are placed inside it, wires from the outer edge */
export const FRAME = 1.5
export const INPUT_Y = HEADER_H / 2

/** CSS variables carrying these numbers to Node.module.css (set on the canvas) — the one place they are defined. */
export const SHAPE_CSS_VARS = { '--header-h': `${HEADER_H}px`, '--row-h': `${ROW_H}px`, '--frame': `${FRAME}px` } as const

/** Where a wire leaves port `y` of a node `w` wide, and where it arrives at a node's input — from the node's outer top-left. */
export const wireFrom = (w: number, y: number) => ({ x: w, y: FRAME + y })
export const WIRE_TO = { x: 0, y: FRAME + INPUT_Y }
/** check info rows (model · retry, input vs difficulty) above its outcome rows */
export const CHECK_INFO_ROWS = 2

const WIDTH: Record<Node['type'], number> = {
  line: 280, choice: 300, do: 270, select: 280, check: 270, call: 260, jump: 250, end: 200,
}

export interface PortSpec {
  /** stable id within the node (the library's port id): next, otherwise, option:<l_>, case:<k_>, outcome:<name>, jump */
  id: string
  kind: Route['kind']
  /** index into routesOf(node) (-1: an outcome of the model the node does not route yet) */
  route: number
  /** offset from the node's top */
  y: number
  /** local target node uid (undefined: unset, or a target outside this conversation) */
  target?: string
  /** what the port is: an option's text, a case's condition, an outcome */
  label: string
  /** an open port the validator requires to be set */
  open: boolean
}

export interface NodeShape {
  w: number
  ports: PortSpec[]
  /** height of the fixed part: header plus rows */
  fixedH: number
}

// the outcomes of each check model (a Check has one port per outcome of its model); set by the canvas from the schema
let checkModels: ReadonlyMap<string, readonly string[]> = new Map()
let checkModelsKey = ''

/** Tell the geometry which outcomes each check model has; returns true when they changed (cached graphs are stale). */
export function setCheckModels(models: ReadonlyMap<string, readonly string[]>): boolean {
  const key = JSON.stringify([...models].sort(([a], [b]) => (a < b ? -1 : 1)))
  if (key === checkModelsKey) return false
  checkModels = models
  checkModelsKey = key
  version++
  return true
}

let version = 0
/** Bumped whenever geometry inputs other than the files change (check models): graph caches compare it. */
export const geometryVersion = (): number => version

export const modelOutcomesOf = (node: Node): readonly string[] | undefined => (node.type === 'check' ? checkModels.get(node.model) : undefined)

/** How many fixed rows a node shows under its header. */
export function rowCount(node: Node): number {
  switch (node.type) {
    case 'choice': return node.options.length + 1
    case 'select': return node.cases.length
    case 'check': return CHECK_INFO_ROWS + portsOf(node, modelOutcomesOf(node)).length
    default: return 0
  }
}

export function nodeShape(node: Node, collapsed: boolean, localUids: ReadonlySet<string>): NodeShape {
  const routes = routesOf(node, '')
  const routeIndex = (path: string) => routes.findIndex(r => r.path === `.${path}` || r.path === path || r.path.endsWith(`.${path}`))
  const ports: PortSpec[] = portsOf(node, modelOutcomesOf(node)).map(p => {
    const row = p.row === undefined ? -1 : node.type === 'check' ? CHECK_INFO_ROWS + p.row : p.row
    const y = collapsed || row < 0 ? HEADER_H / 2 : HEADER_H + row * ROW_H + ROW_H / 2
    const target = p.target !== undefined && localUids.has(p.target) ? p.target : undefined
    return { id: p.id, kind: p.kind === 'jump' ? 'jump' : p.kind, route: p.kind === 'jump' ? routes.findIndex(r => r.kind === 'jump') : routeIndex(p.path), y, ...(target ? { target } : {}), label: p.label, open: p.required && p.target === undefined }
  })
  return { w: WIDTH[node.type], ports, fixedH: HEADER_H + (collapsed ? 0 : rowCount(node) * ROW_H) }
}

/** Width of a node of this type. */
export const nodeWidth = (node: Node): number => WIDTH[node.type]

// ───────────────────────── height estimate ─────────────────────────
// Calibrated against Node.module.css (body gap 5px, padding 8px + 12px; 13px text at 1.35,
// 11–12px chips at 1.4–1.55) and checked in the browser against measured heights for every
// Wayside node; errs on the tall side, so editor-placed nodes never overlap.

const BODY_GAP = 5
const BODY_PAD = 20
const TEXT_LINE = 17.6      // 13px × 1.35
const SMALL_LINE = 17.5     // 11–12px × 1.45–1.55
const CHAR = 7.5            // generous average glyph width of 13px Inter
const SMALL_CHAR = 6.9      // 11px mono / 12px UI

const lines = (text: string, width: number, char: number) => text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil((l.length * char) / width)), 0)

/** A conservative guess of a node's rendered height, before it has been measured. */
export function estimateHeight(node: Node, collapsed: boolean): number {
  const w = WIDTH[node.type]
  const inner = w - 4 - 2 * FRAME - 24          // left border, frame, body padding
  const head = 2 * FRAME + HEADER_H + (collapsed ? 0 : rowCount(node) * ROW_H)
  if (collapsed) return Math.ceil(head)
  const items: number[] = []
  const chip = (src: string) => 4 + lines(src, inner - 52, SMALL_CHAR) * SMALL_LINE
  const actions = (list: { set?: string; to?: string; cmd?: string; args?: Record<string, string> }[]) =>
    list.reduce((h, a) => h + lines(a.set !== undefined ? `${a.set} = ${a.to ?? ''}` : `${a.cmd}(${Object.entries(a.args ?? {}).map(([k, v]) => `${k}: ${v}`).join(', ')}) waits`, inner - 64, SMALL_CHAR) * SMALL_LINE, 4)
  switch (node.type) {
    case 'line': {
      items.push(16)                                                         // speaker
      const v = node.variants[0]
      if (v?.when) items.push(chip(v.when))
      if (v) items.push(lines(v.text, inner, CHAR) * TEXT_LINE)
      if (v?.direction) items.push(lines(`(${v.direction})`, inner, SMALL_CHAR) * SMALL_LINE)
      if (node.variants.length > 1) items.push(22)
      break
    }
    case 'do': items.push(actions(node.do) - 4); break
    case 'call': case 'jump': {
      items.push(21)                                                         // target
      items.push(17)                                                         // the target's title (when it has one)
      if (node.partner) items.push(lines(`partner ${node.partner}`, inner, SMALL_CHAR) * SMALL_LINE + 1)
      for (const [k, v] of Object.entries(node.args ?? {})) items.push(lines(`${k} ${v}`, inner, SMALL_CHAR) * SMALL_LINE + 1)
      break
    }
    case 'end': items.push(19); break
    default: break
  }
  if (node.when) items.push(chip(node.when))
  if (node.type !== 'do' && node.do?.length) items.push(actions(node.do))
  if (node.tags?.length) items.push(16 * Math.ceil(node.tags.join('  ').length * SMALL_CHAR / inner))
  if (items.length === 0) return Math.ceil(head)
  const body = items.reduce((a, b) => a + b, 0) + BODY_GAP * (items.length - 1) + BODY_PAD
  return Math.ceil((head + body) / 4) * 4
}
