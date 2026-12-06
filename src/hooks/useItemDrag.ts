/*
 * hooks/useItemDrag.ts — drag canvas items (nodes and scenarios), the
 * selection moving together. Adapted from the original useNodeDrag (itself
 * from Scriptyard's card drag).
 *
 * During the gesture nothing goes through React: each dragged element's
 * transform and every connected wire's path are written directly (geometry
 * from lib/canvasRegistry), so a 300-node conversation drags at frame rate.
 * On release the whole move is committed once — one layout-file edit, one
 * undo step (store/canvasActions.ts moveItems). A press without movement is
 * a click (selection is handled by the item). The pointer is followed on
 * the window rather than captured, so a click or double-click still reaches
 * the element under it (a row, a text being double-clicked to edit).
 */

import { useCallback } from 'react'
import { STUB_LEN, wirePath } from '@/lib/geometry'
import { itemAt, wiresTouching } from '@/lib/canvasRegistry'
import { moveItems } from '@/store/canvasActions'
import { useViewStore } from '@/store/viewStore'
import { useViewerStore } from '@/store/viewerStore'

const INTERACTIVE = new Set(['BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'A'])

export function useItemDrag(id: string, address: string) {
  return useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (INTERACTIVE.has(target.tagName) || target.closest('[data-no-drag]')) return
    e.stopPropagation()

    const view = useViewStore.getState()
    if (e.shiftKey) { view.toggleSelected(id); return }
    if (!view.selected.has(id)) view.select([id])

    const zoom = useViewerStore.getState().viewport.zoom
    const startX = e.clientX, startY = e.clientY
    const ids = [...useViewStore.getState().selected].filter(x => itemAt(x))
    if (!ids.includes(id) && itemAt(id)) ids.push(id)
    const start = new Map(ids.map(x => [x, { ...itemAt(x)! }]))
    const els = new Map(ids.map(x => [x, document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(x)}"]`)]))
    const wires = wiresTouching(new Set(ids)).map(w => ({
      w, el: document.querySelector<SVGPathElement>(`path[data-wire="${CSS.escape(w.id)}"]`),
      chip: w.stub !== undefined ? document.querySelector<SVGGElement>(`g[data-stub-chip="${CSS.escape(w.id)}"]`) : null,
    }))
    let dragging = false

    const at = (x: string, dx: number, dy: number) => {
      const s = start.get(x)
      if (s) return { x: s.x + dx, y: s.y + dy }
      return itemAt(x) ?? { x: 0, y: 0 }
    }
    const onMove = (me: PointerEvent) => {
      const dx = (me.clientX - startX) / zoom, dy = (me.clientY - startY) / zoom
      if (!dragging && Math.hypot(dx, dy) < 4) return
      dragging = true
      for (const [x, s] of start) { const el = els.get(x); if (el) el.style.transform = `translate(${s.x + dx}px, ${s.y + dy}px)` }
      for (const { w, el, chip } of wires) {
        if (!el) continue
        const a = at(w.from, dx, dy), b = at(w.to, dx, dy)
        const from = { x: a.x + w.fromOffset.x, y: a.y + w.fromOffset.y }
        el.setAttribute('d', wirePath(from, { x: b.x + w.toOffset.x, y: b.y + w.toOffset.y }, w.stub !== undefined))
        if (chip) chip.setAttribute('transform', `translate(${from.x + STUB_LEN}, ${from.y})`)
      }
    }
    const onUp = (ue: PointerEvent) => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      if (!dragging) return
      const dx = (ue.clientX - startX) / zoom, dy = (ue.clientY - startY) / zoom
      moveItems(address, Object.fromEntries([...start].map(([x, s]) => [x, { x: s.x + dx, y: s.y + dy }])), ids.length > 1 ? `Move ${ids.length} items` : 'Move node')
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }, [id, address])
}
