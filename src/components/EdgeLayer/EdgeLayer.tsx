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
 * Wires are selectable: a wide invisible stroke under each takes the
 * click; the selected wire shows what it is (the option's text, the case's
 * condition, the outcome) and a handle at its end that drags to re-target
 * it (drop on empty canvas to clear it, or press Delete). A wire back to an
 * earlier node (a hub's loop) arcs wider (geometry.ts) so loops stay legible.
 * The temporary wire of a drag (lib/wireDrag.ts) lives here too.
 *
 * Only wires with an end in view are drawn (`visible`, from the canvas).
 */

import { memo } from 'react'
import type { WireGeo } from '@/lib/canvasRegistry'
import { edgePath } from '@/lib/geometry'
import { startWireDrag } from '@/lib/wireDrag'
import { connectPort } from '@/store/editActions'
import { useViewStore } from '@/store/viewStore'
import styles from './EdgeLayer.module.css'

interface Props {
  wires: WireGeo[]
  /** top-left of every item */
  at: ReadonlyMap<string, { x: number; y: number }>
  visible: ReadonlySet<string>
  selected: ReadonlySet<string>
  current: string | null
  /** the selected wire's id */
  wire: string | null
}

export const EdgeLayer = memo(function EdgeLayer({ wires, at, visible, selected, current, wire }: Props) {
  let chosen: { w: WireGeo; a: { x: number; y: number }; b: { x: number; y: number } } | null = null
  const paths = wires.map(w => {
    if (!visible.has(w.from) && !visible.has(w.to)) return null
    const a0 = at.get(w.from), b0 = at.get(w.to)
    if (!a0 || !b0) return null
    const a = { x: a0.x + w.fromOffset.x, y: a0.y + w.fromOffset.y }, b = { x: b0.x + w.toOffset.x, y: b0.y + w.toOffset.y }
    const isSel = wire === w.id
    if (isSel) chosen = { w, a, b }
    const hot = isSel || selected.has(w.from) || selected.has(w.to)
    const live = current !== null && w.from === current
    const d = edgePath(a, b)
    return (
      <g key={w.id}>
        {!w.scenario && (
          <path d={d} className={styles.hit} data-wire-hit={w.id}
            onPointerDown={e => e.stopPropagation()}
            onClick={e => { e.stopPropagation(); useViewStore.getState().selectWire(w.id) }}>
            <title>{w.label ?? ''}</title>
          </path>
        )}
        <path
          data-wire={w.id}
          d={d}
          className={`${styles.edge} ${w.scenario ? styles.scenario : ''} ${hot ? styles.hot : ''} ${live ? styles.live : ''} ${isSel ? styles.selected : ''} ${w.kind === 'otherwise' ? styles.otherwise : ''}`}
          markerEnd={hot || live ? 'url(#arw-hot)' : 'url(#arw)'}
        />
      </g>
    )
  })
  const sel = chosen as { w: WireGeo; a: { x: number; y: number }; b: { x: number; y: number } } | null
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
      {paths}
      {sel && (
        <g data-testid="selected-wire">
          {sel.w.label && (
            <g transform={`translate(${sel.a.x + 14}, ${sel.a.y - 10})`}>
              <text className={styles.labelBg}>{truncate(sel.w.label)}</text>
              <text className={styles.label}>{truncate(sel.w.label)}</text>
            </g>
          )}
          <circle
            cx={sel.b.x - 4} cy={sel.b.y} r={7} className={styles.handle} data-testid="wire-end"
            onPointerDown={e => {
              const [from, port] = sel.w.id.split('>')
              startWireDrag(e, {
                from: sel.a, owner: from,
                onNode: uid => { connectPort(from, port, uid); useViewStore.getState().selectWire(`${from}>${port}`) },
                onEmpty: () => { connectPort(from, port, undefined); useViewStore.getState().selectWire(null) },
              })
            }}
          />
        </g>
      )}
      <path data-temp-wire="" className={`${styles.edge} ${styles.temp}`} style={{ display: 'none' }} d="" />
    </svg>
  )
})

const truncate = (s: string) => (s.length > 42 ? `${s.slice(0, 40)}…` : s)
