import type { ComposedModel, Key, LinkRec, EntryRec } from '@/types/model'
import { key, parseKey } from '@/types/model'
import { portLayout } from '@/lib/ports'

/*
 * lib/viewGraph.ts — resolve the composed model into what one canvas shows.
 *
 * Design §6/§8a: one editor graph == one conversation. A link whose destination
 * lives in a DIFFERENT conversation (or module) can't be drawn to a node that
 * isn't on this canvas, so it terminates at a *portal* pseudo-node placed near
 * the origin. Portals are editor-only: their ids are "portal:<linkId>", their
 * positions live in the overlay positions map, and decompose() ignores them.
 *
 * The builder returns everything Canvas + EdgeLayer need: the real entry nodes,
 * the portal nodes, and edges already resolved to view-node ids + origin ports.
 */

export const PORTAL_W = 200
export const PORTAL_INPUT = { x: 0, y: 22 }

/**
 * Deterministic fallback position for a portal node when the overlay has none:
 * placed to the right of its origin, roughly level with the emitting port. The
 * portal is editor-only (decompose ignores it), so this needs no persistence to
 * stay stable across renders — same origin + port => same spot.
 */
export function derivePortalPos(originPos: { x: number; y: number }, fromOffsetY: number) {
  return { x: originPos.x + 320, y: originPos.y + fromOffsetY - PORTAL_INPUT.y }
}

export interface ViewNode {
  id: Key
  entry: EntryRec
}

export interface PortalNode {
  id: string                // "portal:<linkId>"
  link: LinkRec
  destConvKey: Key
  destEntryKey: Key
  destTitle: string
}

export interface ViewEdge {
  linkId: number
  fromNodeId: string
  fromPort: string
  toNodeId: string          // real entry key or portal id
}

export interface ViewGraph {
  nodes: ViewNode[]
  portals: PortalNode[]
  edges: ViewEdge[]
}

export function buildViewGraph(model: ComposedModel, convKey: Key): ViewGraph {
  const { module, id: convId } = parseKey(convKey)

  const nodes: ViewNode[] = Object.values(model.entries)
    .filter(e => e.module === module && e.conversation_id === convId)
    .map(e => ({ id: key(e.module, e.id), entry: e }))

  const onCanvas = new Set(nodes.map(n => n.id))

  // origin entry key -> its port layout, so we know which port each link leaves
  const layoutByOrigin = new Map<Key, ReturnType<typeof portLayout>>()
  for (const n of nodes) {
    layoutByOrigin.set(n.id, portLayout(n.entry, model.links))
  }

  const portals: PortalNode[] = []
  const edges: ViewEdge[] = []

  for (const link of model.links) {
    if (link.detached) continue            // a wireless switch case — no edge
    const fromKey = key(link.origin_module, link.origin_entry_id)
    if (!onCanvas.has(fromKey)) continue   // origin isn't on this canvas

    const layout = layoutByOrigin.get(fromKey)
    const fromPort = layout?.linkPort[link.id] ?? 'out'

    const destKey = key(link.destination_module, link.destination_entry_id)
    const sameConversation =
      link.destination_module === module &&
      link.destination_conversation_id === convId

    if (sameConversation && onCanvas.has(destKey)) {
      edges.push({ linkId: link.id, fromNodeId: fromKey, fromPort, toNodeId: destKey })
    } else {
      const portalId = `portal:${link.id}`
      const destConvKey = key(link.destination_module, link.destination_conversation_id)
      const destConv = model.conversations[destConvKey]
      const destEntry = model.entries[destKey]
      portals.push({
        id: portalId,
        link,
        destConvKey,
        destEntryKey: destKey,
        destTitle: destConv?.title
          ?? (destEntry ? `${link.destination_module}:${link.destination_entry_id}` : 'missing target'),
      })
      edges.push({ linkId: link.id, fromNodeId: fromKey, fromPort, toNodeId: portalId })
    }
  }

  return { nodes, portals, edges }
}
