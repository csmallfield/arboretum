/*
 * components/Node/portDrag.ts — dragging a wire out of a node's output port:
 * onto a node routes the port there, into empty space opens the add-node
 * menu wired from it, and a click (no movement) selects the port.
 */

import { wireFrom } from '@/editor/graph/shapes'
import { itemAt } from '@/lib/canvasRegistry'
import { startWireDrag } from '@/lib/wireDrag'
import { connectPort } from '@/store/editActions'
import { useViewStore } from '@/store/viewStore'

/** Start dragging a wire from port `portId` of node `uid` (y: the port's offset from the node's top). */
export function dragFromPort(e: React.PointerEvent, uid: string, portId: string, w: number, y: number, address: string) {
  if (e.button !== 0) return
  const at = itemAt(uid)
  if (!at) return
  const p = wireFrom(w, y)
  startWireDrag(e, {
    from: { x: at.x + p.x, y: at.y + p.y }, owner: uid,
    onNode: to => connectPort(uid, portId, to),
    onEmpty: (screen, world) => useViewStore.getState().openAddMenu({ x: screen.x, y: screen.y, world, connect: { uid, port: portId } }),
    onClick: () => {
      const v = useViewStore.getState()
      v.select([uid], { kind: 'node', address, uid })
      v.selectPort({ uid, port: portId })
    },
  })
}

