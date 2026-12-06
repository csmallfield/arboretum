/*
 * components/Node/NodeView.tsx — one node on the canvas.
 *
 * All eight node types share one frame: a header (type, badges, diagnostics)
 * where single-output nodes carry their port, the fixed-height rows that
 * carry a Choice's, Select's or Check's ports (Rows.tsx), and a free body
 * (Bodies.tsx) with the gate, actions and tags as chips (Chips.tsx). Ports
 * are placed from the node's shape (editor/graph/shapes.ts) — the same
 * numbers the edge layer uses — so wires always meet them.
 *
 * Right-click (or a long press on touch) opens its menu: play from here,
 * open a call's target, collapse, copy the uid.
 *
 * Memoised: during a pan nothing re-renders; during a drag the transform is
 * written directly (useItemDrag). The rendered height is reported for
 * auto-layout (editor/graph/heights.ts) through one shared ResizeObserver.
 */

import { memo, useEffect, useRef, useState } from 'react'
import type { Diagnostic } from '@/bdf4'
import { ContextMenu, type ContextMenuItem } from '@/components/ContextMenu/ContextMenu'
import type { GraphNode } from '@/editor/graph/graph'
import { worst } from '@/editor/graph/diagnosticIndex'
import { reportHeight } from '@/editor/graph/heights'
import { useItemDrag } from '@/hooks/useItemDrag'
import { useLongPress } from '@/hooks/useLongPress'
import { toggleCollapsed } from '@/store/canvasActions'
import { usePlayStore } from '@/store/playStore'
import { toast } from '@/store/toastStore'
import { useViewStore } from '@/store/viewStore'
import { DoBody, EndBody, LineBody, TargetBody } from './Bodies'
import { DoChip, TagsChip, WhenChip } from './Chips'
import { NODE_META } from './meta'
import { CheckRows, ChoiceRows, SelectRows } from './Rows'
import styles from './Node.module.css'

const observer = typeof ResizeObserver !== 'undefined'
  ? new ResizeObserver(entries => {
    for (const e of entries) {
      const el = e.target as HTMLElement
      if (el.dataset.itemId) reportHeight(el.dataset.itemId, el.offsetHeight)
    }
  })
  : null

interface Props {
  g: GraphNode
  address: string
  selected: boolean
  current: boolean
  diagnostics?: Diagnostic[]
  entries?: string[]
}

export const NodeView = memo(function NodeView({ g, address, selected, current, diagnostics, entries }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const onDrag = useItemDrag(g.uid, address)
  // touch: a long press opens the same menu as a right-click (it cancels the drag it started)
  const longPress = useLongPress(p => {
    p.cancelDrag()
    useViewStore.getState().select([g.uid], { kind: 'node', address, uid: g.uid })
    setMenu({ x: p.clientX, y: p.clientY })
  })
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => { longPress.onPointerDown(e); onDrag(e) }
  const node = g.node
  const meta = NODE_META[node.type]

  useEffect(() => {
    const el = ref.current
    if (!el || !observer) return
    observer.observe(el)
    return () => observer.unobserve(el)
  }, [])

  const select = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (e.shiftKey) return
    useViewStore.getState().select([g.uid], { kind: 'node', address, uid: g.uid })
  }

  const severity = worst(diagnostics)
  const pickBadge = (node.type === 'line' || node.type === 'select') && node.pick && node.pick !== 'first' ? node.pick : null
  const target = node.type === 'call' || (node.type === 'jump' && !node.target.startsWith('#')) ? node.target : null

  const items: ContextMenuItem[] = [
    { label: '▶ Play from here', onClick: () => { useViewStore.getState().setPanel('playOpen', true); usePlayStore.getState().play({ kind: 'node', conversation: address, node: g.uid }) } },
    ...(target ? [{ label: `Open ${target}`, onClick: () => useViewStore.getState().open(target) }] : []),
    { label: g.collapsed ? 'Expand' : 'Collapse', divider: true, onClick: () => toggleCollapsed(address, g.uid) },
    { label: 'Copy uid', onClick: () => { void navigator.clipboard?.writeText(g.uid); toast.info(`Copied ${g.uid}`) } },
  ]

  return (
    <div
      ref={ref}
      data-item-id={g.uid}
      data-node=""
      data-type={node.type}
      data-swatch={meta.swatch}
      data-selected={selected || undefined}
      data-current={current || undefined}
      className={styles.node}
      style={{ transform: `translate(${g.x}px, ${g.y}px)`, width: g.shape.w }}
      onPointerDown={onDown}
      onClick={select}
      onDoubleClick={e => { e.stopPropagation(); toggleCollapsed(address, g.uid) }}
      onContextMenu={e => { e.preventDefault(); e.stopPropagation(); useViewStore.getState().select([g.uid], { kind: 'node', address, uid: g.uid }); setMenu({ x: e.clientX, y: e.clientY }) }}
    >
      {entries && (
        <div className={styles.entries}>
          {entries.map(e => <span key={e} className={styles.entry} title={`entry “${e}”`}>{e === 'start' ? '▶ start' : `▷ ${e}`}</span>)}
        </div>
      )}
      <div className={`${styles.port} ${styles.portIn}`} />
      <header className={styles.header}>
        <span className={styles.typeDot} />
        <span className={styles.typeLabel}>{meta.label}</span>
        {pickBadge && <span className={styles.badge} title="pick mode">{pickBadge}</span>}
        {node.when && g.collapsed && <span className={styles.badge} title={`when ${node.when}`}>when</span>}
        {g.collapsed && node.type === 'line' && <span className={styles.collapsedText}>{node.variants[0]?.text}</span>}
        <span className={styles.spacer} />
        {severity && (
          <span className={styles.diag} data-severity={severity} title={diagnostics!.map(d => `${d.severity} ${d.code}: ${d.message}`).join('\n')}>
            {diagnostics!.length}
          </span>
        )}
        {g.collapsed && <span className={styles.collapsedMark} title="collapsed (double-click to expand)">▸</span>}
      </header>

      {!g.collapsed && (
        <>
          {node.type === 'choice' && <ChoiceRows node={node} />}
          {node.type === 'select' && <SelectRows node={node} />}
          {node.type === 'check' && <CheckRows node={node} />}
          <Body g={g} />
        </>
      )}

      {g.shape.ports.map(p => (
        <div key={p.id} className={`${styles.port} ${styles.portOut}`} data-connected={p.target ? 'true' : undefined} data-kind={p.kind} style={{ top: p.y }} title={p.label ?? p.kind} />
      ))}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
    </div>
  )
})

function Body({ g }: { g: GraphNode }) {
  const node = g.node
  const chips = (
    <>
      {node.when && <WhenChip src={node.when} />}
      {node.type !== 'do' && node.do?.length ? <DoChip actions={node.do} /> : null}
      {node.tags?.length ? <TagsChip tags={node.tags} /> : null}
    </>
  )
  let content: React.ReactNode = null
  switch (node.type) {
    case 'line': content = <LineBody node={node} />; break
    case 'do': content = <DoBody node={node} />; break
    case 'call': case 'jump': content = <TargetBody node={node} />; break
    case 'end': content = <EndBody node={node} />; break
    default: break
  }
  if (!content && !node.when && !node.do?.length && !node.tags?.length) return null
  return <div className={styles.body}>{node.type === 'line' ? <>{content}{chips}</> : <>{chips}{content}</>}</div>
}
