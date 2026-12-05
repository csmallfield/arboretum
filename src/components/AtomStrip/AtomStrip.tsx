import { useRef } from 'react'
import { useProjectStore, NODE_W, NODE_H, autoConnectOrigin, slotRightOf } from '@/store/projectStore'
import { useGraphStore } from '@/store/graphStore'
import { useSelectionStore } from '@/store/selectionStore'
import { viewportCenterWorld } from '@/lib/viewportMath'
import { resolveNodeKinds } from '@/lib/nodeKinds'
import type { NodeKind } from '@/lib/nodeKinds'
import { Tooltip } from '@/components/Tooltip/Tooltip'
import styles from './AtomStrip.module.css'

/*
 * AtomStrip — the node palette. It offers authoring ARCHETYPES (Say, Ask,
 * Check, Hub, Jump…) drawn from the active template's node_kinds — the
 * editor's workflow opinion ("template 1" by default) — not raw BDF roles.
 * Advanced flow archetypes (Branch/Set/Event) are intentionally kept off the
 * palette; they remain reachable from the inspector's Type dropdown.
 *
 * Clicking an archetype creates the node (its role + sensible defaults, e.g. a
 * Check gets a check object) at the centre of the visible canvas, then
 * selects + inspects it. If exactly one wireable node is selected, the new node
 * is instead placed one column to its right and auto-connected from it (one
 * undo step) — and since the new node becomes the selection, repeated clicks
 * build a chain.
 */
const GROUP_ORDER: Array<'Content' | 'Flow'> = ['Content', 'Flow']

export function AtomStrip() {
  const model = useProjectStore(s => s.model)
  const createEntry = useProjectStore(s => s.createEntry)
  const activeConversation = useGraphStore(s => s.activeConversation)
  const setInspectorTarget = useGraphStore(s => s.setInspectorTarget)
  const cascade = useRef<{ t: number; n: number }>({ t: 0, n: 0 })

  if (!model || !activeConversation) return null

  const kinds = resolveNodeKinds(model).filter(k => !k.advanced)

  const spawn = (kind: NodeKind) => {
    // rapid repeated spawns step diagonally so they don't stack exactly
    const now = Date.now()
    const within = now - cascade.current.t < 1200
    cascade.current = { t: now, n: within ? cascade.current.n + 1 : 0 }
    const step = cascade.current.n * 28
    const from = autoConnectOrigin(activeConversation)
    const slot = from ? slotRightOf(from) : null
    const c = viewportCenterWorld()
    const pos = slot ?? { x: c.x - NODE_W / 2 + step, y: c.y - NODE_H / 2 + step }
    const k = createEntry(activeConversation, kind.role, pos, kind.id, from)
    if (!k) return
    useSelectionStore.getState().select(k)
    setInspectorTarget({ kind: 'entry', key: k })
  }

  return (
    <div className={styles.strip}>
      {GROUP_ORDER.map(group => {
        const inGroup = kinds.filter(k => k.group === group)
        if (inGroup.length === 0) return null
        return (
          <div key={group} className={styles.group}>
            <span className={styles.groupLabel}>{group}</span>
            {inGroup.map(k => (
              <Tooltip key={k.id} text={k.hint} placement="top">
                <button className={styles.atom} data-swatch={k.swatch} onClick={() => spawn(k)}>
                  <span className={styles.dot} data-swatch={k.swatch} />
                  <span className={styles.atomLabel}>{k.label}</span>
                </button>
              </Tooltip>
            ))}
          </div>
        )
      })}
    </div>
  )
}
