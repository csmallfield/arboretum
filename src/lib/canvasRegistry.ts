/*
 * lib/canvasRegistry.ts — shared geometry of the open canvas, for gestures.
 *
 * The canvas publishes, whenever its graph changes, where every item sits
 * (nodes, scenarios: id → top-left) and where every wire's endpoints are
 * (which item, which offset). Drag gestures read it to move items and
 * recompute connected wire paths imperatively — bypassing React for the
 * whole gesture, then committing once (the Backdrop / useNodeDrag technique
 * from the original editor). Nothing here is state React renders from.
 */

export interface Pt { x: number; y: number }

export interface WireGeo {
  id: string
  from: string
  fromOffset: Pt
  to: string
  toOffset: Pt
  /** scenario wires are drawn dashed and land on the input */
  scenario?: boolean
  /** what the wire is (an option's text, a case's condition, an outcome), shown when it is selected or hovered */
  label?: string
  kind?: string
  /** drawn as a return stub: a short wire and a chip naming the target (its label) instead of the full loop */
  stub?: string
}

const items = new Map<string, Pt & { w: number; h: number }>()
const wires = new Map<string, WireGeo>()

export function publishCanvas(list: Iterable<[string, Pt & { w: number; h: number }]>, wireList: Iterable<WireGeo>): void {
  items.clear()
  for (const [id, p] of list) items.set(id, p)
  wires.clear()
  for (const w of wireList) wires.set(w.id, w)
}

export function itemAt(id: string): (Pt & { w: number; h: number }) | undefined {
  return items.get(id)
}

export function allItems(): IterableIterator<[string, Pt & { w: number; h: number }]> {
  return items.entries()
}

export function wiresTouching(ids: ReadonlySet<string>): WireGeo[] {
  const out: WireGeo[] = []
  for (const w of wires.values()) if (ids.has(w.from) || ids.has(w.to)) out.push(w)
  return out
}
