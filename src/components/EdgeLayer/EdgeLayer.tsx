/*
 * components/EdgeLayer/EdgeLayer.tsx — the wires of the open conversation.
 *
 * One SVG inside the canvas world, so it pans and zooms with the nodes for
 * free (the original editor's bespoke edge layer; no React Flow). Each wire
 * is a cubic bezier from an output port to the target's input
 * (lib/geometry.ts), its endpoints computed from the node shapes
 * (editor/graph/shapes.ts wireFrom / WIRE_TO) — the same numbers the nodes
 * place their ports with. Scenario wires are dashed. Wires of selected nodes
 * and of the node Playtest is at are highlighted. Each path carries
 * data-wire so drags can move it without React (hooks/useItemDrag.ts).
 *
 * Only wires with an end in view are drawn (`visible`, from the canvas).
 */

import { memo } from 'react'
import type { WireGeo } from '@/lib/canvasRegistry'
import { edgePath } from '@/lib/geometry'
import styles from './EdgeLayer.module.css'

interface Props {
  wires: WireGeo[]
  /** top-left of every item */
  at: ReadonlyMap<string, { x: number; y: number }>
  visible: ReadonlySet<string>
  selected: ReadonlySet<string>
  current: string | null
}

export const EdgeLayer = memo(function EdgeLayer({ wires, at, visible, selected, current }: Props) {
  return (
    <svg className={styles.layer} width="1" height="1" aria-hidden="true">
      <defs>
        <marker id="arw" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" className={styles.arrow} />
        </marker>
        <marker id="arw-hot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" className={styles.arrowHot} />
        </marker>
      </defs>
      {wires.map(w => {
        if (!visible.has(w.from) && !visible.has(w.to)) return null
        const a = at.get(w.from), b = at.get(w.to)
        if (!a || !b) return null
        const hot = selected.has(w.from) || selected.has(w.to)
        const live = current !== null && w.from === current
        const d = edgePath({ x: a.x + w.fromOffset.x, y: a.y + w.fromOffset.y }, { x: b.x + w.toOffset.x, y: b.y + w.toOffset.y })
        return (
          <path
            key={w.id}
            data-wire={w.id}
            d={d}
            className={`${styles.edge} ${w.scenario ? styles.scenario : ''} ${hot ? styles.hot : ''} ${live ? styles.live : ''}`}
            markerEnd={hot || live ? 'url(#arw-hot)' : 'url(#arw)'}
          />
        )
      })}
    </svg>
  )
})
