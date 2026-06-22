/*
 * lib/edgeRegistry.ts — shared edge geometry, EdgeLayer -> useNodeDrag.
 *
 * EdgeLayer is the single source of truth for where every edge's endpoints
 * sit (which node, which port offset). It publishes that here each render.
 * useNodeDrag reads it during a drag so it can recompute connected edge paths
 * imperatively — bypassing React for the duration of the gesture, exactly the
 * pattern Backdrop uses to carry contained cards (design §6).
 */

export interface EdgeGeo {
  linkId: number
  fromNodeId: string
  fromOffset: { x: number; y: number }
  toNodeId: string
  toOffset: { x: number; y: number }
}

const edges = new Map<number, EdgeGeo>()

export function publishEdges(list: EdgeGeo[]) {
  edges.clear()
  for (const e of list) edges.set(e.linkId, e)
}

export function edgesTouching(nodeIds: Set<string>): EdgeGeo[] {
  const out: EdgeGeo[] = []
  for (const e of edges.values()) {
    if (nodeIds.has(e.fromNodeId) || nodeIds.has(e.toNodeId)) out.push(e)
  }
  return out
}
