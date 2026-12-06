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
 * earlier node arcs as a U under the nodes (geometry.ts).
 *
 * Return stubs (the canvas decides which wires are returns): a short wire
 * from the port ending in a chip that names the target ("↩ menu"). It is
 * still the real connection — the stub is selectable and deletable like
 * any wire, and the chip drags to re-target it (onto a node; into empty
 * canvas clears it) or, clicked, selects and pans to the target. Hovering
 * the chip, or the target's "returns" badge, draws the full wire as a
 * dashed ghost while the pointer stays.
 * The temporary wire of a drag (lib/wireDrag.ts) lives here too.
 *
 * Only wires with an end in view are drawn (`visible`, from the canvas).
 */

import { memo } from 'react'
import type { WireGeo } from '@/lib/canvasRegistry'
import { edgePath, STUB_LEN, stubChipWidth, wirePath } from '@/lib/geometry'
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
  address: string | null
}

export const EdgeLayer = memo(function EdgeLayer({ wires, at, visible, selected, current, wire, address }: Props) {
  const hover = useViewStore(s => s.hoverReturn)
  let chosen: { w: WireGeo; a: { x: number; y: number }; b: { x: number; y: number } } | null = null
  const ghosts: React.ReactNode[] = []
  const paths = wires.map(w => {
    const stub = w.stub !== undefined
    if (!visible.has(w.from) && (stub || !visible.has(w.to))) return null
    const a0 = at.get(w.from), b0 = at.get(w.to)
    if (!a0 || !b0) return null
    const a = { x: a0.x + w.fromOffset.x, y: a0.y + w.fromOffset.y }, b = { x: b0.x + w.toOffset.x, y: b0.y + w.toOffset.y }
    const isSel = wire === w.id
    if (isSel) chosen = { w, a, b }
    const hot = isSel || selected.has(w.from) || selected.has(w.to)
    const live = current !== null && w.from === current
    const d = wirePath(a, b, stub)
    if (stub && (isSel || hover?.wire === w.id || hover?.target === w.to)) ghosts.push(<path key={`ghost:${w.id}`} d={edgePath(a, b)} className={`${styles.edge} ${styles.ghost}`} markerEnd="url(#arw-hot)" />)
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
          markerEnd={stub ? undefined : hot || live ? 'url(#arw-hot)' : 'url(#arw)'}
        />
        {stub && <StubChip w={w} at={a} hot={hot || live || hover?.wire === w.id || hover?.target === w.to} address={address} />}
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
      {ghosts}
      {sel && (
        <g data-testid="selected-wire">
          {sel.w.label && sel.w.stub === undefined && (
            <g transform={`translate(${sel.a.x + 14}, ${sel.a.y - 10})`}>
              <text className={styles.labelBg}>{truncate(sel.w.label)}</text>
              <text className={styles.label}>{truncate(sel.w.label)}</text>
            </g>
          )}
          {sel.w.stub === undefined && <circle
            cx={sel.b.x - 4} cy={sel.b.y} r={7} className={styles.handle} data-testid="wire-end"
            onPointerDown={e => {
              const [from, port] = sel.w.id.split('>')
              startWireDrag(e, {
                from: sel.a, owner: from,
                onNode: uid => { connectPort(from, port, uid); useViewStore.getState().selectWire(`${from}>${port}`) },
                onEmpty: () => { connectPort(from, port, undefined); useViewStore.getState().selectWire(null) },
              })
            }}
          />}
        </g>
      )}
      <path data-temp-wire="" className={`${styles.edge} ${styles.temp}`} style={{ display: 'none' }} d="" />
    </svg>
  )
})

/**
 * The chip at the end of a return stub: "↩ <target>". Hover draws the full wire; a click selects the
 * target and brings it into view; a drag re-targets the wire (into empty canvas clears it).
 */
function StubChip({ w, at, hot, address }: { w: WireGeo; at: { x: number; y: number }; hot: boolean; address: string | null }) {
  const label = `↩ ${w.stub}`
  const width = stubChipWidth(w.stub ?? '')
  const [from, port] = w.id.split('>')
  return (
    <g data-stub-chip={w.id} transform={`translate(${at.x + STUB_LEN}, ${at.y})`} className={`${styles.chip} ${hot ? styles.chipHot : ''}`} data-testid="return-stub"
      onPointerEnter={() => useViewStore.getState().setHoverReturn({ wire: w.id })}
      onPointerLeave={() => useViewStore.getState().setHoverReturn(null)}
      onPointerDown={e => {
        startWireDrag(e, {
          from: at, owner: from,
          onNode: uid => connectPort(from, port, uid),
          onEmpty: () => connectPort(from, port, undefined),
          onClick: () => { useViewStore.getState().setHoverReturn(null); if (address) useViewStore.getState().open(address, w.to) },
        })
      }}>
      <title>{`returns to ${w.stub} (${w.label ?? ''}) — click to go there, drag to re-target`}</title>
      <rect x={0} y={-10} width={width} height={20} rx={10} />
      <text x={10} y={4}>{label}</text>
    </g>
  )
}

const truncate = (s: string) => (s.length > 42 ? `${s.slice(0, 40)}…` : s)
