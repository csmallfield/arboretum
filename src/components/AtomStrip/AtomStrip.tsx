import { useProjectStore, NODE_W, NODE_H } from '@/store/projectStore'
import { useGraphStore } from '@/store/graphStore'
import { useSelectionStore } from '@/store/selectionStore'
import { viewportCenterWorld } from '@/lib/viewportMath'
import { ENTRY_ROLES, ROLE_META } from '@/types/model'
import type { Role } from '@/types/model'
import styles from './AtomStrip.module.css'

/*
 * AtomStrip — the role palette, grouped Content / Flow / Organize (design §8).
 * Clicking a role creates that node at the centre of the visible canvas in the
 * active conversation, then selects + inspects it. It is the no-pointer
 * counterpart to double-click / Tab / right-click-menu creation on the canvas.
 *
 * "Organize" currently offers the group container, which is a line entry with
 * is_group set — folding the eighth BDF role onto a flag (design §0). Backdrops
 * are drawn on the canvas, not spawned from here, so they're not in the strip.
 */

const GROUP_ORDER: Array<'Content' | 'Flow' | 'Organize'> = ['Content', 'Flow', 'Organize']

export function AtomStrip() {
  const model = useProjectStore(s => s.model)
  const createEntry = useProjectStore(s => s.createEntry)
  const updateEntryMeta = useProjectStore(s => s.updateEntryMeta)
  const activeConversation = useGraphStore(s => s.activeConversation)
  const setInspectorTarget = useGraphStore(s => s.setInspectorTarget)

  if (!model || !activeConversation) return null

  const spawn = (role: Role, asGroup: boolean) => {
    const c = viewportCenterWorld()
    const k = createEntry(activeConversation, role, { x: c.x - NODE_W / 2, y: c.y - NODE_H / 2 })
    if (!k) return
    if (asGroup) updateEntryMeta(k, { is_group: true })
    useSelectionStore.getState().select(k)
    setInspectorTarget({ kind: 'entry', key: k })
  }

  const byGroup = (g: string) => ENTRY_ROLES.filter(r => ROLE_META[r].group === g)

  return (
    <div className={styles.strip}>
      {GROUP_ORDER.map(group => {
        const roles = byGroup(group)
        if (group === 'Organize') {
          // Organize has no dedicated role; offer the group container explicitly.
          return (
            <div key={group} className={styles.group}>
              <span className={styles.groupLabel}>{group}</span>
              <button className={styles.atom} data-swatch={ROLE_META.line.swatch}
                title="Group container (line with is_group)"
                onClick={() => spawn('line', true)}>
                <span className={styles.dot} data-swatch="fog" />
                <span className={styles.atomLabel}>Group</span>
              </button>
            </div>
          )
        }
        if (roles.length === 0) return null
        return (
          <div key={group} className={styles.group}>
            <span className={styles.groupLabel}>{group}</span>
            {roles.map(r => (
              <button key={r} className={styles.atom} data-swatch={ROLE_META[r].swatch}
                title={ROLE_META[r].hint}
                onClick={() => spawn(r, false)}>
                <span className={styles.dot} data-swatch={ROLE_META[r].swatch} />
                <span className={styles.atomLabel}>{ROLE_META[r].label}</span>
              </button>
            ))}
          </div>
        )
      })}
    </div>
  )
}
