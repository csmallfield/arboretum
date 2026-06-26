import { useRef } from 'react'
import { useProjectStore, NODE_W, NODE_H } from '@/store/projectStore'
import { useGraphStore } from '@/store/graphStore'
import { useSelectionStore } from '@/store/selectionStore'
import { viewportCenterWorld } from '@/lib/viewportMath'
import { ENTRY_ROLES, ROLE_META } from '@/types/model'
import type { Role } from '@/types/model'
import { Tooltip } from '@/components/Tooltip/Tooltip'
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

// Fuller descriptions for tooltips (ROLE_META.hint stays terse for node placeholders).
const ROLE_TOOLTIP: Record<Role, string> = {
  line: 'A spoken line. Has a speaker and DialogueText; runs its effect and follows its outgoing links.',
  choice: 'A player-selectable option (MenuText). Its condition gates availability; an optional check routes to success/failure.',
  hub: 'A re-entry / menu point that gathers many incoming links — the conversation\u2019s wheel-center that other nodes jump back to.',
  jump: 'An unconditional goto. Can target another conversation or module, where it appears as a portal.',
  condition: 'A pure branch (no visible text). Routes true/false from its expression, link policy, and false-condition action.',
  set: 'A pure effect — assigns a variable, then follows its single link. No visible text.',
  event: 'Emits a named engine signal (cutscene, quest trigger, etc.), then follows its link.',
}

export function AtomStrip() {
  const model = useProjectStore(s => s.model)
  const createEntry = useProjectStore(s => s.createEntry)
  const updateEntryMeta = useProjectStore(s => s.updateEntryMeta)
  const activeConversation = useGraphStore(s => s.activeConversation)
  const setInspectorTarget = useGraphStore(s => s.setInspectorTarget)
  const cascade = useRef<{ t: number; n: number }>({ t: 0, n: 0 })

  if (!model || !activeConversation) return null

  const spawn = (role: Role, asGroup: boolean) => {
    // rapid repeated spawns step diagonally so they don't stack exactly
    const now = Date.now()
    const within = now - cascade.current.t < 1200
    cascade.current = { t: now, n: within ? cascade.current.n + 1 : 0 }
    const step = cascade.current.n * 28
    const c = viewportCenterWorld()
    const k = createEntry(activeConversation, role, { x: c.x - NODE_W / 2 + step, y: c.y - NODE_H / 2 + step })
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
              <Tooltip text="An organizational container. Folds child entries under it; exported as a node with is_group set." placement="top">
                <button className={styles.atom} data-swatch={ROLE_META.line.swatch}
                  onClick={() => spawn('line', true)}>
                  <span className={styles.dot} data-swatch="fog" />
                  <span className={styles.atomLabel}>Group</span>
                </button>
              </Tooltip>
            </div>
          )
        }
        if (roles.length === 0) return null
        return (
          <div key={group} className={styles.group}>
            <span className={styles.groupLabel}>{group}</span>
            {roles.map(r => (
              <Tooltip key={r} text={ROLE_TOOLTIP[r]} placement="top">
                <button className={styles.atom} data-swatch={ROLE_META[r].swatch}
                  onClick={() => spawn(r, false)}>
                  <span className={styles.dot} data-swatch={ROLE_META[r].swatch} />
                  <span className={styles.atomLabel}>{ROLE_META[r].label}</span>
                </button>
              </Tooltip>
            ))}
          </div>
        )
      })}
    </div>
  )
}
