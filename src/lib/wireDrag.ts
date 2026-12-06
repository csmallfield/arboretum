/*
 * lib/wireDrag.ts — dragging a wire: from an output port to a node (sets
 * that port's target), from a port into empty space (opens the add-node
 * menu, and the node it creates is wired from that port), or a selected
 * wire's end to another node (re-target) or into empty space (clear).
 *
 * Like node drags, the gesture never goes through React: a temporary path
 * in the edge layer (data-temp-wire) follows the pointer, and the node
 * under the pointer is marked data-drop-target (highlighted by CSS); the
 * whole card is the drop target, not just its input. The result is
 * committed once, as one edit, on release.
 */

import { edgePath } from './geometry'
import { screenToWorld } from './viewportMath'

export interface WireDragSpec {
  /** world point the wire leaves from */
  from: { x: number; y: number }
  /** the node (or scenario) the wire belongs to — a drop back on it with no movement is a click */
  owner: string
  /** dropping on a node */
  onNode: (uid: string) => void
  /** dropping on empty canvas (screen and world point) */
  onEmpty: (screen: { x: number; y: number }, world: { x: number; y: number }) => void
  /** released without moving */
  onClick?: () => void
}

const nodeUnder = (x: number, y: number): HTMLElement | null =>
  (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-node]') ?? null

export function startWireDrag(e: PointerEvent | React.PointerEvent, spec: WireDragSpec): void {
  e.stopPropagation()
  e.preventDefault()
  const path = document.querySelector<SVGPathElement>('path[data-temp-wire]')
  const sx = e.clientX, sy = e.clientY
  let moved = false
  let over: HTMLElement | null = null
  document.body.dataset.wiring = ''
  const mark = (el: HTMLElement | null) => {
    if (over === el) return
    if (over) delete over.dataset.dropTarget
    over = el
    if (over) over.dataset.dropTarget = ''
  }
  const onMove = (m: PointerEvent) => {
    if (!moved && Math.hypot(m.clientX - sx, m.clientY - sy) < 4) return
    moved = true
    const w = screenToWorld(m.clientX, m.clientY)
    const el = nodeUnder(m.clientX, m.clientY)
    mark(el)
    if (path) {
      path.style.display = ''
      path.setAttribute('d', edgePath(spec.from, w))
    }
  }
  const onUp = (u: PointerEvent) => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
    delete document.body.dataset.wiring
    if (path) path.style.display = 'none'
    const el = over
    mark(null)
    if (!moved) { spec.onClick?.(); return }
    const uid = el?.dataset.itemId
    if (uid) spec.onNode(uid)
    else if ((document.elementFromPoint(u.clientX, u.clientY) as HTMLElement | null)?.closest('[data-testid="canvas"]')) {
      spec.onEmpty({ x: u.clientX, y: u.clientY }, screenToWorld(u.clientX, u.clientY))
    }
  }
  const onCancel = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
    delete document.body.dataset.wiring
    if (path) path.style.display = 'none'
    mark(null)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
}
