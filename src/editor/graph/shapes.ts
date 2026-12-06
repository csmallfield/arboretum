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

import { routesOf, type Node, type Route } from '@/bdf4'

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
  /** stable id within the node: next, otherwise, option:<line uid>, case:<i>, outcome:<name>, jump */
  id: string
  kind: Route['kind']
  /** index into routesOf(node) */
  route: number
  /** offset from the node's top */
  y: number
  /** local target node uid (undefined: unset, or a target outside this conversation) */
  target?: string
  label?: string
}

export interface NodeShape {
  w: number
  ports: PortSpec[]
  /** height of the fixed part: header plus rows */
  fixedH: number
}

/** The row each route occupies (Choice options keep their row index, include rows have no port). */
function rowPorts(node: Node, routes: Route[]): { route: number; row: number; id: string; label?: string }[] {
  const out: { route: number; row: number; id: string; label?: string }[] = []
  switch (node.type) {
    case 'choice': {
      let r = 0
      node.options.forEach((o, row) => { if ('uid' in o) out.push({ route: r++, row, id: `option:${o.uid}` }) })
      out.push({ route: r, row: node.options.length, id: 'otherwise', label: 'otherwise' })
      return out
    }
    case 'select':
      return routes.map((_, i) => ({ route: i, row: i, id: `case:${i}` }))
    case 'check':
      return routes.map((rt, i) => {
        const name = rt.path.slice(rt.path.lastIndexOf('.') + 1)
        return { route: i, row: CHECK_INFO_ROWS + i, id: `outcome:${name}`, label: name }
      })
    default:
      return routes.map((_, i) => ({ route: i, row: -1, id: i === 0 ? (node.type === 'jump' ? 'jump' : 'next') : `out:${i}` }))
  }
}

/** How many fixed rows a node shows under its header. */
export function rowCount(node: Node): number {
  switch (node.type) {
    case 'choice': return node.options.length + 1
    case 'select': return node.cases.length
    case 'check': return CHECK_INFO_ROWS + Object.keys(node.outcomes ?? {}).length
    default: return 0
  }
}

export function nodeShape(node: Node, collapsed: boolean, localUids: ReadonlySet<string>): NodeShape {
  const routes = routesOf(node, '')
  const ports = rowPorts(node, routes).map(p => {
    const r = routes[p.route]
    const y = collapsed || p.row < 0 ? HEADER_H / 2 : HEADER_H + p.row * ROW_H + ROW_H / 2
    const target = r?.target !== undefined && localUids.has(r.target) ? r.target : undefined
    return { id: p.id, kind: r?.kind ?? 'next', route: p.route, y, ...(target ? { target } : {}), ...(p.label ? { label: p.label } : {}) }
  })
  return { w: WIDTH[node.type], ports, fixedH: HEADER_H + (collapsed ? 0 : rowCount(node) * ROW_H) }
}

/** Width of a node of this type. */
export const nodeWidth = (node: Node): number => WIDTH[node.type]

// ───────────────────────── height estimate ─────────────────────────

const CHAR_W = 7.1        // average glyph width of the 13px body font
const LINE_H = 18.5
const CHIP_H = 20
const PAD = 22            // body padding top + bottom

const textLines = (text: string, w: number) => text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil((l.length * CHAR_W) / (w - 28))), 0)

/** A conservative guess of a node's rendered height (rounded up), before it has been measured. */
export function estimateHeight(node: Node, collapsed: boolean): number {
  const shape = { w: WIDTH[node.type] }
  let h = HEADER_H + (collapsed ? 0 : rowCount(node) * ROW_H)
  if (collapsed) return h
  let body = 0
  const chips = (node.when ? 1 : 0) + (node.do?.length ? 1 : 0) + (node.tags?.length ? 1 : 0)
  switch (node.type) {
    case 'line': {
      body += LINE_H                                  // speaker
      if (node.variants[0]) body += textLines(node.variants[0].text, shape.w) * LINE_H
      if (node.variants[0]?.when) body += CHIP_H
      if (node.variants.length > 1) body += CHIP_H + 4
      break
    }
    case 'do': body += Math.max(1, node.do.length) * LINE_H; break
    case 'call': body += LINE_H * (1 + (node.entry ? 1 : 0) + Object.keys(node.args ?? {}).length + (node.partner ? 1 : 0)); break
    case 'jump': body += LINE_H * (1 + (node.entry ? 1 : 0) + Object.keys(node.args ?? {}).length); break
    case 'end': body += LINE_H; break
    default: break
  }
  body += chips * (CHIP_H + 4)
  if (node.type === 'do') body -= node.do?.length ? CHIP_H + 4 : 0     // a Do's actions are its body, not a chip
  if (body > 0) h += body + PAD
  return Math.ceil(h / 4) * 4
}
