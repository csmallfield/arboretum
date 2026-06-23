import { useCallback } from 'react'
import { useProjectStore } from '@/store/projectStore'
import { useSelectionStore } from '@/store/selectionStore'
import { edgesTouching } from '@/lib/edgeRegistry'
import { edgePath } from '@/lib/geometry'
import { derivePortalPos } from '@/lib/viewGraph'

/*
 * useNodeDrag — ported from Scriptyard's useCardDrag (design §5b: node UX ≈
 * card UX). Differences:
 *   - operates on view-node ids (entry keys OR "portal:<id>")
 *   - on each pointermove it also recomputes the `d` of every connected edge
 *     path imperatively, so edges follow nodes at 60fps without React renders
 *     (the Backdrop contained-cards technique, design §6)
 *   - commits the whole group in one moveEntries() call = one undo step
 *
 * Both native stopImmediatePropagation and React stopPropagation are kept so
 * neither the canvas pan loop nor parent React handlers see this pointerdown.
 */

const INTERACTIVE_TAGS = new Set(['BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'A'])

export function useNodeDrag(nodeId: string, getViewerZoom: () => number, isOpen: boolean) {
  const moveEntries = useProjectStore(s => s.moveEntries)

  return useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (INTERACTIVE_TAGS.has(target.tagName)) return
    if (target.closest('[data-port]')) return            // ports start a connection, not a drag
    if (isOpen && !target.closest('[data-drag-handle]')) return

    e.nativeEvent.stopImmediatePropagation()
    e.stopPropagation()

    const sel = useSelectionStore.getState()
    if (e.shiftKey) {
      if (sel.selectedIds.has(nodeId)) { sel.removeFromSelection(nodeId); return }
      sel.addToSelection(nodeId)
    } else if (!sel.selectedIds.has(nodeId)) {
      sel.select(nodeId)
    }

    const handleEl = e.currentTarget
    handleEl.setPointerCapture(e.pointerId)

    const zoom = getViewerZoom()
    const startX = e.clientX, startY = e.clientY

    const positions = useProjectStore.getState().positions
    // only drag selected nodes that have a position
    const dragIds = [...useSelectionStore.getState().selectedIds].filter(id => positions[id])
    if (!dragIds.includes(nodeId) && positions[nodeId]) dragIds.push(nodeId)
    const startPos = new Map<string, { x: number; y: number }>(
      dragIds.map(id => [id, { ...positions[id] }]),
    )
    const draggedSet = new Set(dragIds)
    const connected = edgesTouching(draggedSet)

    let dragging = false

    const livePos = (id: string, dx: number, dy: number) => {
      const sp = startPos.get(id)
      if (sp) return { x: sp.x + dx, y: sp.y + dy }
      return positions[id] ?? { x: 0, y: 0 }
    }

    const onMove = (me: PointerEvent) => {
      const dx = (me.clientX - startX) / zoom
      const dy = (me.clientY - startY) / zoom
      if (!dragging && Math.hypot(dx, dy) < 4) return
      dragging = true

      for (const [id, sp] of startPos) {
        const el = document.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`)
        if (el) el.style.transform = `translate(${sp.x + dx}px, ${sp.y + dy}px)`
      }
      for (const edge of connected) {
        const from = livePos(edge.fromNodeId, dx, dy)
        // A portal endpoint isn't in `positions` (its position is derived from
        // its origin node). When the origin is what we're dragging, recompute
        // the portal's spot the same way PortalNode does and move it too, so
        // the wire stays attached instead of snapping to world-origin (0,0).
        let to: { x: number; y: number }
        if (edge.toNodeId.startsWith('portal:') && !positions[edge.toNodeId]) {
          to = derivePortalPos(from, edge.fromOffset.y)
          const pEl = document.querySelector<HTMLElement>(
            `[data-node-root][data-node-id="${CSS.escape(edge.toNodeId)}"]`)
          if (pEl) pEl.style.transform = `translate(${to.x}px, ${to.y}px)`
        } else {
          to = livePos(edge.toNodeId, dx, dy)
        }
        const path = document.querySelector<SVGPathElement>(`path[data-link-id="${edge.linkId}"]`)
        if (path) {
          path.setAttribute('d', edgePath(
            { x: from.x + edge.fromOffset.x, y: from.y + edge.fromOffset.y },
            { x: to.x + edge.toOffset.x, y: to.y + edge.toOffset.y },
          ))
        }
      }
    }

    const onUp = (ue: PointerEvent) => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      if (!dragging) return
      const dx = (ue.clientX - startX) / zoom
      const dy = (ue.clientY - startY) / zoom
      moveEntries([...startPos.entries()].map(([id, sp]) => ({ key: id, pos: { x: sp.x + dx, y: sp.y + dy } })))
    }

    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId, isOpen, getViewerZoom, moveEntries])
}
