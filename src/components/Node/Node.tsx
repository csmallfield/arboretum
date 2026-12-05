import React, { useCallback, useState } from 'react'
import { useProjectStore, NODE_W, assetDisplayName, currentRootIfDifferent } from '@/store/projectStore'
import { useSelectionStore } from '@/store/selectionStore'
import { useGraphStore } from '@/store/graphStore'
import { useValidationStore } from '@/store/validationStore'
import { useConnectStore } from '@/store/connectStore'
import { useNodeDrag } from '@/hooks/useNodeDrag'
import { portLayout, portsHeight, PORT_TOP } from '@/lib/ports'
import { problemsForEntry } from '@/lib/validate'
import { screenToWorld } from '@/lib/viewportMath'
import { ROLE_META, findTextField } from '@/types/model'
import { resolveNodeKinds, archetypeOf, normalizeRole } from '@/lib/nodeKinds'
import type { Key, Role, EntryRec } from '@/types/model'
import { key } from '@/types/model'
import { ContextMenu } from '@/components/ContextMenu/ContextMenu'
import type { ContextMenuItem } from '@/components/ContextMenu/ContextMenu'
import styles from './Node.module.css'

/*
 * Node — renders one dialogue entry (design §5b: a node IS a single entry, no
 * card/entity/instance triple). Port layout is role-dependent and comes from
 * lib/ports so the EdgeLayer path math agrees. Output ports start a connection
 * draw; input ports are drop targets. Dragging the body moves the node (and any
 * co-selected nodes) via useNodeDrag, which also live-follows connected edges.
 */

/*
 * Where a dragged wire lands. An input port wins (its padded hit area is
 * deliberately large); failing that, releasing anywhere over another node's
 * card connects to that node's input — nodes have a single input, so the card
 * is an unambiguous, far bigger target. Releasing over the wire's own origin
 * card does nothing (only its input port makes a self-loop, e.g. a hub
 * re-entry). Portals are not drop targets.
 */
function dropTargetAt(clientX: number, clientY: number, originKey: Key): Key | null {
  const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null
  const portNode = el?.closest('[data-port][data-port-side="in"]')?.getAttribute('data-node-id')
  if (portNode) return portNode
  const cardNode = el?.closest('[data-node-root]')?.getAttribute('data-node-id')
  if (cardNode && cardNode !== originKey && !cardNode.startsWith('portal:')) return cardNode
  return null
}

interface NodeProps {
  entryKey: Key
  getViewerZoom: () => number
}

/** Human description of a node's availability gate, for the ⊘ badge tooltip. */
function gateTooltip(entry: EntryRec): string {
  const cond = entry.condition ?? ''
  if (entry.role === 'choice' || entry.role === 'hub') {
    const mode = entry.visibility === 'hide' ? 'hidden' : entry.visibility === 'locked' ? 'greyed out' : 'shown'
    return `Available only if: ${cond}\n(${mode} otherwise)`
  }
  const mode = entry.false_condition_action === 'Block' ? 'blocks flow' : 'passes through'
  return `Runs only if: ${cond}\n(${mode} otherwise)`
}

export function NodeComponent({ entryKey, getViewerZoom }: NodeProps) {
  const entry = useProjectStore(s => s.model?.entries[entryKey])
  const template = useProjectStore(s => s.model?.template)
  const entryMetaForNode = useProjectStore(s => s.entryMeta[entryKey])
  const links = useProjectStore(s => s.model?.links ?? [])
  const pos = useProjectStore(s => s.positions[entryKey])
  const assets = useProjectStore(s => s.model?.assets)
  const createLink = useProjectStore(s => s.createLink)

  const isSelected = useSelectionStore(s => s.selectedIds.has(entryKey))
  const setInspectorTarget = useGraphStore(s => s.setInspectorTarget)
  const problems = useValidationStore(s => s.problems)

  const duplicateEntries = useProjectStore(s => s.duplicateEntries)
  const copyEntries = useProjectStore(s => s.copyEntries)
  const deleteEntries = useProjectStore(s => s.deleteEntries)
  const setRootEntry = useProjectStore(s => s.setRootEntry)
  const updateEntryMeta = useProjectStore(s => s.updateEntryMeta)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)

  // right-click: ensure this node is in the selection, then open the menu.
  // actions operate on the whole entry selection so multi-select works.
  const onContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const sel = useSelectionStore.getState()
    if (!sel.selectedIds.has(entryKey)) sel.select(entryKey)
    setMenu({ x: e.clientX, y: e.clientY })
  }, [entryKey])

  const selectedEntryKeys = () =>
    [...useSelectionStore.getState().selectedIds].filter(id => !id.startsWith('edge:') && !id.startsWith('portal:'))

  const onDragDown = useNodeDrag(entryKey, getViewerZoom, false)

  const onPortDown = useCallback((e: React.PointerEvent, portId: string) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const start = useProjectStore.getState()
    const here = start.positions[entryKey]
    if (!here || !start.model) return
    const layout = portLayout(start.model.entries[entryKey]!, start.model.links)
    const off = layout.offsets[portId] ?? { x: NODE_W, y: 22 }
    const from = { x: here.x + off.x, y: here.y + off.y }
    const connect = useConnectStore.getState()
    connect.begin({ fromNodeId: entryKey, fromPort: portId, from, to: from })
    document.body.dataset.connecting = ''

    const onMove = (me: PointerEvent) => {
      connect.moveTo(screenToWorld(me.clientX, me.clientY))
    }
    const onUp = (ue: PointerEvent) => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      connect.clear()
      delete document.body.dataset.connecting
      const targetNode = dropTargetAt(ue.clientX, ue.clientY, entryKey)
      if (targetNode) createLink(entryKey, targetNode, portId)
    }
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
  }, [entryKey, createLink])

  // Grab an existing wire by its destination (input) end: drag onto another
  // input to reconnect, or release in empty space to disconnect. Unambiguous
  // for single-input nodes; on a hub (many inputs) it grabs the most recently
  // added wire.
  const onInputPortDown = useCallback((e: React.PointerEvent, _portId: string) => {
    if (e.button !== 0) return
    const store = useProjectStore.getState()
    const m = store.model
    const self = m?.entries[entryKey]
    if (!m || !self) return
    const incoming = m.links.filter(l => !l.detached && l.destination_module === self.module && l.destination_entry_id === self.id)
    if (incoming.length === 0) return            // nothing to grab; ignore
    e.stopPropagation()
    e.preventDefault()
    const grabbed = incoming.reduce((a, b) => (b.id > a.id ? b : a))
    const originKey = key(grabbed.origin_module, grabbed.origin_entry_id)
    const originEntry = m.entries[originKey]
    const originPos = store.positions[originKey]
    if (!originEntry || !originPos) return
    const layout = portLayout(originEntry, m.links)
    const originPort = layout.linkPort[grabbed.id] ?? 'out'
    const off = layout.offsets[originPort] ?? { x: NODE_W, y: 22 }
    const from = { x: originPos.x + off.x, y: originPos.y + off.y }
    const connect = useConnectStore.getState()
    connect.begin({ fromNodeId: originKey, fromPort: originPort, from, to: from, reconnectLinkId: grabbed.id })

    const startX = e.clientX, startY = e.clientY
    let moved = false
    const onMove = (me: PointerEvent) => {
      if (!moved && Math.hypot(me.clientX - startX, me.clientY - startY) < 4) return
      if (!moved) document.body.dataset.connecting = ''
      moved = true
      connect.moveTo(screenToWorld(me.clientX, me.clientY))
    }
    const onUp = (ue: PointerEvent) => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      connect.clear()
      delete document.body.dataset.connecting
      if (!moved) return                          // a click, not a drag — leave the wire
      const targetNode = dropTargetAt(ue.clientX, ue.clientY, originKey)
      const s2 = useProjectStore.getState()
      s2.reconnectLink(grabbed.id, targetNode ? targetNode : null)
    }
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
  }, [entryKey])

  if (!entry || !pos) return null

  const archetype = template ? archetypeOf(entry, entryMetaForNode, resolveNodeKinds({ template })) : undefined
  const meta = archetype ?? ROLE_META[normalizeRole(entry.role) as Role]
  const layout = portLayout(entry, links)
  const minH = Math.max(96, portsHeight(layout) + 12)

  const myProblems = problemsForEntry(problems, entryKey)
  const errCount = myProblems.filter(p => p.severity === 'error').length
  const warnCount = myProblems.filter(p => p.severity === 'warning').length

  const primaryField = findTextField(entry.fields) ?? entry.fields[0]
  const bodyText = primaryField?.value?.trim()

  const speakerName = (() => {
    if (entry.speaker_module === undefined || entry.speaker_ref === undefined) return null
    const a = assets?.[key(entry.speaker_module, entry.speaker_ref)]
    if (!a) return `${entry.speaker_module}:${entry.speaker_ref}`
    return assetDisplayName(a)
  })()

  const onSelect = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (e.shiftKey) useSelectionStore.getState().addToSelection(entryKey)
    else useSelectionStore.getState().select(entryKey)
    setInspectorTarget({ kind: 'entry', key: entryKey })
  }

  const outPorts = layout.ports.filter(p => p.side === 'out')

  return (
    <div
      data-node-id={entryKey}
      data-node-root=""
      data-swatch={meta.swatch}
      data-selected={isSelected ? 'true' : undefined}
      data-role={entry.role}
      className={styles.node}
      style={{ transform: `translate(${pos.x}px, ${pos.y}px)`, width: NODE_W, minHeight: minH }}
      onPointerDown={onDragDown}
      onClick={onSelect}
      onContextMenu={onContextMenu}
    >
      {/* input port — press+drag to detach/reconnect the incoming wire */}
      <div
        data-port=""
        data-port-side="in"
        data-port-id="in"
        data-node-id={entryKey}
        className={`${styles.port} ${styles.portIn}`}
        title="input — drag off to disconnect"
        onPointerDown={(e) => onInputPortDown(e, 'in')}
      />

      <div className={styles.header}>
        <span className={styles.roleDot} />
        <span className={styles.roleLabel}>{meta.label}</span>
        {entry.is_root && <span className={styles.rootBadge} title="Root entry">root</span>}
        {entry.condition && <span className={styles.gateBadge} title={gateTooltip(entry)}>⊘</span>}
        {entry.ends_conversation && <span className={styles.endBadge} title="Ends the conversation">END</span>}
        <span className={styles.id}>#{entry.id}</span>
      </div>

      <div className={styles.body}>
        {speakerName && <span className={styles.speaker}>{speakerName}</span>}
        {entry.role === 'branch'
          ? (() => {
              const outs = links.filter(l => l.origin_module === entry.module && l.origin_entry_id === entry.id)
              const cases = outs.filter(l => l.branch !== 'default').length
              const hasDefault = outs.some(l => l.branch === 'default')
              return <span className={styles.placeholder}>{cases} case{cases === 1 ? '' : 's'} · {hasDefault ? 'default set' : 'no default'}</span>
            })()
          : bodyText
            ? <span className={styles.text}>{bodyText}</span>
            : <span className={styles.placeholder}>{meta.hint}</span>}
        {entry.check && (
          <span className={styles.check}>
            check · {entry.check.resolution} · {String(entry.check.difficulty)}
          </span>
        )}
        {entry.condition && <span className={styles.cond}>if {entry.condition}</span>}
        {entry.effect && <span className={styles.effect}>do {entry.effect}</span>}
        {entry.role === 'hub' && (entry.menu_variants?.length ?? 0) > 1 && (
          <span className={styles.check}>↻ {entry.menu_variants!.length} prompts · {entry.menu_mode ?? 'clamp'}</span>
        )}
      </div>

      {(entry.visibility !== 'show' || errCount > 0 || warnCount > 0) && (
        <div className={styles.badges}>
          {entry.visibility !== 'show' && <span className={styles.vis}>{entry.visibility}</span>}
          {errCount > 0 && <span className={styles.err} title={myProblems.filter(p => p.severity === 'error').map(p => p.message).join('\n')}>{errCount}⚠</span>}
          {warnCount > 0 && <span className={styles.warn} title={myProblems.filter(p => p.severity === 'warning').map(p => p.message).join('\n')}>{warnCount}</span>}
        </div>
      )}

      {/* end cap — a terminal node draws a stub where the out port would be */}
      {entry.ends_conversation && outPorts.length === 0 && (
        <div className={styles.endCap} style={{ top: PORT_TOP }} title="Conversation ends here">■ end</div>
      )}

      {/* output ports */}
      {outPorts.map((p, i) => {
        const off = layout.offsets[p.id]
        return (
          <div
            key={p.id}
            data-port=""
            data-port-side="out"
            data-port-id={p.id}
            data-node-id={entryKey}
            className={`${styles.port} ${styles.portOut} ${p.kind ? styles[`kind_${p.kind}`] : ''}`}
            style={{ top: off?.y ?? (44 + i * 24) }}
            onPointerDown={e => onPortDown(e, p.id)}
            title={p.label ?? p.id}
          >
            {p.label && <span className={styles.portLabel}>{p.label}</span>}
          </div>
        )
      })}

      {menu && (() => {
        const sel = selectedEntryKeys()
        const many = sel.length > 1
        const endVal = !entry.ends_conversation
        const items: ContextMenuItem[] = [
          { label: many ? `Duplicate ${sel.length} nodes` : 'Duplicate', shortcut: '⌘D', onClick: () => duplicateEntries(sel) },
          { label: many ? `Copy ${sel.length} nodes` : 'Copy', shortcut: '⌘C', onClick: () => copyEntries(sel) },
        ]
        if (!many) {
          items.push({ label: 'Set as root', divider: true, disabled: entry.is_root, onClick: () => {
            const cur = currentRootIfDifferent(entryKey)
            if (cur && !confirm(`"${ROLE_META[cur.role as Role]?.label ?? cur.role} #${cur.id}" is currently the conversation root. Switch the root to this node?`)) return
            setRootEntry(entryKey)
          } })
        }
        items.push({
          label: many
            ? `${endVal ? 'Mark' : 'Unmark'} ${sel.length} nodes as conversation end`
            : (entry.ends_conversation ? 'Unmark conversation end' : 'Mark as conversation end'),
          divider: many,
          onClick: () => { for (const k of sel) updateEntryMeta(k, { ends_conversation: endVal }) },
        })
        items.push({ label: many ? `Delete ${sel.length} nodes` : 'Delete', divider: true, danger: true, onClick: () => { deleteEntries(sel); useSelectionStore.getState().clearSelection() } })
        return <ContextMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />
      })()}
    </div>
  )
}
