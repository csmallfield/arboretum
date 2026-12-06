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
 * Editing on the canvas:
 *   - an output port drags a wire (lib/wireDrag.ts): onto a node to route it,
 *     into empty space to create a node wired from it; a click selects the
 *     port (the next node created is wired from it; Alt+↑/↓ moves its row).
 *     Open ports (what the validator flags) are drawn hollow and pulsing.
 *   - double-click a Line's text, an option, a condition chip or a case to
 *     edit it in place (InPlace.tsx); double-click the header collapses.
 *   - an entry marker drags onto another node to move the entry.
 *   - while a wire is dragged, the whole card is the drop target.
 *   - an unreachable node is dimmed.
 *
 * Right-click (or a long press on touch) opens its menu.
 *
 * Memoised: during a pan nothing re-renders; during a drag the transform is
 * written directly (useItemDrag). The rendered height is reported for
 * auto-layout (editor/graph/heights.ts) through one shared ResizeObserver.
 */

import { memo, useEffect, useRef, useState } from 'react'
import type { Diagnostic, NodeType } from '@/bdf4'
import { ContextMenu, type ContextMenuItem } from '@/components/ContextMenu/ContextMenu'
import type { GraphNode } from '@/editor/graph/graph'
import { worst } from '@/editor/graph/diagnosticIndex'
import { reportHeight } from '@/editor/graph/heights'
import { HEADER_H, ROW_H } from '@/editor/graph/shapes'
import { useItemDrag } from '@/hooks/useItemDrag'
import { useLongPress } from '@/hooks/useLongPress'
import { itemAt } from '@/lib/canvasRegistry'
import { startWireDrag } from '@/lib/wireDrag'
import { toggleCollapsed } from '@/store/canvasActions'
import { addNode, copySelection, deleteSelection, duplicateSelection, edits, extractSelection } from '@/store/editActions'
import { usePlayStore } from '@/store/playStore'
import { useProjectStore } from '@/store/projectStore'
import { toast } from '@/store/toastStore'
import { showUsages } from '@/store/usageActions'
import { useViewStore, type InPlace } from '@/store/viewStore'
import { DoBody, EndBody, LineBody, TargetBody } from './Bodies'
import { DoChip, TagsChip, WhenChip } from './Chips'
import { InPlaceEditor } from './InPlace'
import { dragFromPort } from './portDrag'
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
  /** index of the node in the conversation file (member paths) */
  index: number
  selected: boolean
  current: boolean
  diagnostics?: Diagnostic[]
  entries?: string[]
  /** the field being edited in place on this node, if any */
  editing: InPlace | null
  /** the selected port of this node, if any */
  port: string | null
  unreachable: boolean
  /** how many return stubs point at this node (its "returns" badge; hovering it shows their wires) */
  returns: number
}

export const NodeView = memo(function NodeView({ g, address, index, selected, current, diagnostics, entries, editing, port, unreachable, returns }: Props) {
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
    const v = useViewStore.getState()
    v.select([g.uid], { kind: 'node', address, uid: g.uid })
    if (v.port?.uid !== g.uid) v.selectPort(null)
  }

  const severity = worst(diagnostics)
  const pickBadge = (node.type === 'line' || node.type === 'select') && node.pick && node.pick !== 'first' ? node.pick : null
  const target = node.type === 'call' || (node.type === 'jump' && !node.target.startsWith('#')) ? node.target : null

  const add = (t: NodeType) => () => addNode(t, null, { uid: g.uid, port: '' })
  const items: ContextMenuItem[] = [
    { label: '▶ Play from here', onClick: () => { useViewStore.getState().setPanel('playOpen', true); usePlayStore.getState().play({ kind: 'node', conversation: address, node: g.uid }) } },
    ...(target ? [{ label: `Open ${target}`, onClick: () => useViewStore.getState().open(target) }] : []),
    { label: 'Add Line after', divider: true, onClick: add('line') },
    { label: 'Add Choice after', onClick: add('choice') },
    { label: 'Add End after', onClick: add('end') },
    { label: 'Duplicate', shortcut: 'Ctrl+D', divider: true, onClick: duplicateSelection },
    { label: 'Extract to topic/scene…', onClick: () => void extractSelection() },
    { label: 'Copy', shortcut: 'Ctrl+C', onClick: () => { copySelection() } },
    { label: 'Make "start" point here', onClick: () => { const d = useProjectStore.getState().doc; if (d) edits.moveEntry(d, address, 'start', g.uid) } },
    { label: g.collapsed ? 'Expand' : 'Collapse', divider: true, onClick: () => toggleCollapsed(address, g.uid) },
    { label: 'Find usages (seen / count / scenarios)', onClick: () => showUsages({ kind: 'uid', uid: g.uid }) },
    ...(node.type === 'line' || node.type === 'choice' ? (node.type === 'line' ? node.variants : node.options.filter(o => !('include' in o))).map((l, i) => ({ label: `Find usages of line ${i + 1} (${l.uid})`, onClick: () => showUsages({ kind: 'uid', uid: l.uid }) })) : []),
    { label: 'Copy uid', onClick: () => { void navigator.clipboard?.writeText(g.uid); toast.info(`Copied ${g.uid}`) } },
    { label: 'Delete', shortcut: 'Del', danger: true, divider: true, onClick: deleteSelection },
  ]

  // where the in-place editor sits: over the row it edits, or at the top of the body
  const editTop = (() => {
    if (!editing) return 0
    if (editing.kind === 'option' && node.type === 'choice') return HEADER_H + Math.max(0, node.options.findIndex(o => o.uid === editing.row)) * ROW_H
    if (editing.kind === 'case' && node.type === 'select') return HEADER_H + Math.max(0, node.cases.findIndex(c => c.uid === editing.row)) * ROW_H
    return g.shape.fixedH + 4
  })()

  return (
    <div
      ref={ref}
      data-item-id={g.uid}
      data-node=""
      data-type={node.type}
      data-swatch={meta.swatch}
      data-selected={selected || undefined}
      data-current={current || undefined}
      data-unreachable={unreachable || undefined}
      data-editing={editing ? '' : undefined}
      className={styles.node}
      style={{ transform: `translate(${g.x}px, ${g.y}px)`, width: g.shape.w }}
      onPointerDown={onDown}
      onClick={select}
      onDoubleClick={e => e.stopPropagation()}
      onContextMenu={e => { e.preventDefault(); e.stopPropagation(); if (!useViewStore.getState().selected.has(g.uid)) useViewStore.getState().select([g.uid], { kind: 'node', address, uid: g.uid }); setMenu({ x: e.clientX, y: e.clientY }) }}
    >
      {entries && (
        <div className={styles.entries}>
          {entries.map(e => <EntryMarker key={e} name={e} uid={g.uid} address={address} />)}
        </div>
      )}
      <div className={`${styles.port} ${styles.portIn}`} />
      <header className={styles.header} onDoubleClick={e => { e.stopPropagation(); toggleCollapsed(address, g.uid) }} title="Double-click to collapse">
        <span className={styles.typeDot} />
        <span className={styles.typeLabel}>{meta.label}</span>
        {pickBadge && <span className={styles.badge} title="pick mode">{pickBadge}</span>}
        {node.when && g.collapsed && <span className={styles.badge} title={`when ${node.when}`}>when</span>}
        {g.collapsed && node.type === 'line' && <span className={styles.collapsedText}>{node.variants[0]?.text}</span>}
        <span className={styles.spacer} />
        {returns > 0 && (
          <span className={styles.returns} data-testid="returns-badge" title={`${returns} wire${returns === 1 ? '' : 's'} return here (hover to show them)`}
            onPointerEnter={() => useViewStore.getState().setHoverReturn({ target: g.uid })} onPointerLeave={() => useViewStore.getState().setHoverReturn(null)}>
            ↩ returns: {returns}
          </span>
        )}
        {severity && (
          <span className={styles.diag} data-severity={severity} title={diagnostics!.map(d => `${d.severity} ${d.code}: ${d.message}`).join('\n')}
            onClick={e => { e.stopPropagation(); useViewStore.getState().select([g.uid], { kind: 'node', address, uid: g.uid }) }}>
            {diagnostics!.length}
          </span>
        )}
        {g.collapsed && <span className={styles.collapsedMark} title="collapsed (double-click to expand)">▸</span>}
      </header>

      {!g.collapsed && (
        <>
          {node.type === 'choice' && <ChoiceRows node={node} address={address} port={port} />}
          {node.type === 'select' && <SelectRows node={node} address={address} port={port} />}
          {node.type === 'check' && <CheckRows node={node} address={address} port={port} />}
          <Body g={g} />
        </>
      )}

      {g.shape.ports.map(p => (
        <div
          key={p.id}
          className={`${styles.port} ${styles.portOut}`}
          data-port={p.id}
          data-connected={p.target ? 'true' : undefined}
          data-open={p.open || undefined}
          data-selected={port === p.id || undefined}
          data-kind={p.kind}
          style={{ top: p.y }}
          title={`${p.label}${p.open ? ' — open: drag to a node, or into empty space to add one' : ''}`}
          onPointerDown={e => dragFromPort(e, g.uid, p.id, g.shape.w, p.y, address)}
          onClick={e => e.stopPropagation()}
        />
      ))}
      {editing && <InPlaceEditor node={node} address={address} index={index} editing={editing} top={editTop} />}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
    </div>
  )
})

/** An entry marker: drag it onto another node to point the entry there. */
function EntryMarker({ name, uid, address }: { name: string; uid: string; address: string }) {
  return (
    <span
      className={styles.entry} title={`entry “${name}” — drag onto another node to move it`} data-entry={name}
      onPointerDown={e => {
        const at = itemAt(uid)
        if (!at) return
        startWireDrag(e, {
          from: { x: at.x + 20, y: at.y - 10 }, owner: uid,
          onNode: to => { if (to !== uid && to.startsWith('n_')) { const d = useProjectStore.getState().doc; if (d) edits.moveEntry(d, address, name, to) } },
          onEmpty: () => undefined,
        })
      }}
    >{name === 'start' ? '▶ start' : `▷ ${name}`}</span>
  )
}

function Body({ g }: { g: GraphNode }) {
  const node = g.node
  const editWhen = (e: React.MouseEvent) => { e.stopPropagation(); useViewStore.getState().editInPlace({ uid: node.uid, kind: 'when' }) }
  const chips = (
    <>
      {node.when && <div onDoubleClick={editWhen} title="Double-click to edit"><WhenChip src={node.when} /></div>}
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
