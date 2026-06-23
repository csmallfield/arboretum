import { useProjectStore } from '@/store/projectStore'
import { useGraphStore } from '@/store/graphStore'
import { derivePortalPos, PORTAL_W } from '@/lib/viewGraph'
import type { PortalNode } from '@/lib/viewGraph'
import { portLayout } from '@/lib/ports'
import styles from './PortalNode.module.css'

/*
 * PortalNode — design §8a. A link leaving this conversation can't terminate on
 * a node that isn't on this canvas, so it lands on a portal: a compact target
 * showing the destination conversation + entry. Clicking it navigates there.
 * Editor-only — never written by decompose().
 */

interface Props {
  portal: PortalNode
  getViewerZoom: () => number
}

export function PortalNodeComponent({ portal }: Props) {
  const positions = useProjectStore(s => s.positions)
  const model = useProjectStore(s => s.model)
  const setActive = useGraphStore(s => s.setActiveConversation)
  const setInspector = useGraphStore(s => s.setInspectorTarget)

  // position: overlay override, else derived from origin + emitting port row
  let pos = positions[portal.id]
  if (!pos && model) {
    const origin = model.entries[`${portal.link.origin_module}:${portal.link.origin_entry_id}`]
    const originPos = positions[`${portal.link.origin_module}:${portal.link.origin_entry_id}`]
    if (origin && originPos) {
      const layout = portLayout(origin, model.links)
      const off = layout.offsets[layout.linkPort[portal.link.id] ?? 'out'] ?? { y: 44 }
      pos = derivePortalPos(originPos, off.y)
    }
  }
  if (!pos) return null

  const crossModule = portal.link.destination_module !== portal.link.origin_module

  return (
    <div
      className={styles.portal}
      data-node-id={portal.id}
      data-node-root=""
      style={{ transform: `translate(${pos.x}px, ${pos.y}px)`, width: PORTAL_W }}
      onClick={(e) => {
        e.stopPropagation()
        setInspector({ kind: 'link', id: portal.link.id })
        setActive(portal.destConvKey)
      }}
      title={`Jump to ${portal.destConvKey} · entry ${portal.link.destination_entry_id}`}
    >
      <div
        data-port=""
        data-port-side="in"
        data-port-id="in"
        data-node-id={portal.id}
        className={styles.port}
      />
      <span className={styles.glyph}>↪</span>
      <div className={styles.text}>
        <span className={styles.label}>{crossModule ? 'cross-module jump' : 'jump'}</span>
        <span className={styles.dest}>{portal.destTitle}</span>
        <span className={styles.sub}>{portal.link.destination_module} · #{portal.link.destination_entry_id}</span>
      </div>
    </div>
  )
}
