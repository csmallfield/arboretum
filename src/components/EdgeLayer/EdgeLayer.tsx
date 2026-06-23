import { useEffect, useMemo } from 'react'
import { useProjectStore } from '@/store/projectStore'
import { useGraphStore } from '@/store/graphStore'
import { useSelectionStore } from '@/store/selectionStore'
import { useConnectStore } from '@/store/connectStore'
import { buildViewGraph, PORTAL_INPUT, derivePortalPos } from '@/lib/viewGraph'
import { portLayout, INPUT_Y } from '@/lib/ports'
import { edgePath } from '@/lib/geometry'
import { publishEdges } from '@/lib/edgeRegistry'
import type { EdgeGeo } from '@/lib/edgeRegistry'
import { WORLD_SIZE } from '@/lib/world'
import styles from './EdgeLayer.module.css'

/*
 * EdgeLayer — the bespoke edge layer (design §6). One SVG sized to the world,
 * living inside the .world transform, so it pans/zooms for free (the thing
 * React Flow would otherwise buy, at the cost of owning the viewport).
 *
 * It resolves the active conversation's view graph, computes port-accurate
 * endpoints (shared with Node via lib/ports), publishes geometry to the edge
 * registry so useNodeDrag can move edges imperatively at 60fps, and renders the
 * in-progress connection rubber-band from connectStore.
 */

const IN_OFFSET = { x: 0, y: INPUT_Y }

export function EdgeLayer() {
  const convKey = useGraphStore(s => s.activeConversation)
  const model = useProjectStore(s => s.model)
  const positions = useProjectStore(s => s.positions)
  const links = useProjectStore(s => s.model?.links ?? [])
  const setInspectorTarget = useGraphStore(s => s.setInspectorTarget)
  const pending = useConnectStore(s => s.pending)
  const selectedIds = useSelectionStore(s => s.selectedIds)

  const geos = useMemo<EdgeGeo[]>(() => {
    if (!model || !convKey) return []
    const vg = buildViewGraph(model, convKey)
    const layoutCache = new Map<string, ReturnType<typeof portLayout>>()
    const layoutFor = (nodeId: string) => {
      let l = layoutCache.get(nodeId)
      if (!l) { l = portLayout(model.entries[nodeId]!, model.links); layoutCache.set(nodeId, l) }
      return l
    }
    const portalById = new Map(vg.portals.map(p => [p.id, p]))

    const geos: EdgeGeo[] = []
    for (const e of vg.edges) {
      const fromPos = positions[e.fromNodeId]
      if (!fromPos) continue
      const fromOffset = layoutFor(e.fromNodeId).offsets[e.fromPort] ?? { x: 240, y: 44 }

      let toPos = positions[e.toNodeId]
      let toOffset = IN_OFFSET
      if (portalById.has(e.toNodeId)) {
        toPos = positions[e.toNodeId] ?? derivePortalPos(fromPos, fromOffset.y)
        toOffset = PORTAL_INPUT
      }
      if (!toPos) continue
      geos.push({ linkId: e.linkId, fromNodeId: e.fromNodeId, fromOffset, toNodeId: e.toNodeId, toOffset })
    }
    return geos
  }, [model, convKey, positions, links])

  useEffect(() => { publishEdges(geos) }, [geos])

  if (!model || !convKey) return null

  return (
    <svg className={styles.layer} width={WORLD_SIZE} height={WORLD_SIZE} aria-hidden="true">
      <defs>
        <marker id="arw" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--color-border-strong)" />
        </marker>
        <marker id="arw-sel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--color-accent)" />
        </marker>
      </defs>

      {geos.map(g => {
        if (pending?.reconnectLinkId === g.linkId) return null   // being dragged off
        const from = positions[g.fromNodeId]
        const to = positions[g.toNodeId] ?? derivePortalPos(from, g.fromOffset.y)
        if (!from || !to) return null
        const d = edgePath(
          { x: from.x + g.fromOffset.x, y: from.y + g.fromOffset.y },
          { x: to.x + g.toOffset.x, y: to.y + g.toOffset.y },
        )
        const link = model.links.find(l => l.id === g.linkId)
        const selected = selectedIds.has(`edge:${g.linkId}`)
        const cls = [
          styles.edge,
          selected ? styles.selected : '',
          link?.priority === 'High' ? styles.high : '',
          link?.priority === 'Low' ? styles.low : '',
          link?.condition ? styles.conditional : '',
        ].join(' ').trim()
        return (
          <g key={g.linkId}>
            {/* fat invisible hit path */}
            <path d={d} className={styles.hit} onClick={(e) => {
              e.stopPropagation()
              useSelectionStore.getState().select(`edge:${g.linkId}`)
              setInspectorTarget({ kind: 'link', id: g.linkId })
            }} />
            <path
              data-link-id={g.linkId}
              d={d}
              className={cls}
              markerEnd={selected ? 'url(#arw-sel)' : 'url(#arw)'}
            />
          </g>
        )
      })}

      {pending && (
        <path
          className={styles.pending}
          d={edgePath(pending.from, pending.to)}
        />
      )}
    </svg>
  )
}
