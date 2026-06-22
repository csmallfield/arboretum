import React, { useCallback } from 'react'
import { useProjectStore, NODE_W } from '@/store/projectStore'
import { useSelectionStore } from '@/store/selectionStore'
import { useGraphStore } from '@/store/graphStore'
import { useValidationStore } from '@/store/validationStore'
import { useConnectStore } from '@/store/connectStore'
import { useNodeDrag } from '@/hooks/useNodeDrag'
import { portLayout, portsHeight } from '@/lib/ports'
import { problemsForEntry } from '@/lib/validate'
import { screenToWorld } from '@/lib/viewportMath'
import { ROLE_META } from '@/types/model'
import type { Key } from '@/types/model'
import { key } from '@/types/model'
import styles from './Node.module.css'

/*
 * Node — renders one dialogue entry (design §5b: a node IS a single entry, no
 * card/entity/instance triple). Port layout is role-dependent and comes from
 * lib/ports so the EdgeLayer path math agrees. Output ports start a connection
 * draw; input ports are drop targets. Dragging the body moves the node (and any
 * co-selected nodes) via useNodeDrag, which also live-follows connected edges.
 */

interface NodeProps {
  entryKey: Key
  getViewerZoom: () => number
}

export function NodeComponent({ entryKey, getViewerZoom }: NodeProps) {
  const entry = useProjectStore(s => s.model?.entries[entryKey])
  const links = useProjectStore(s => s.model?.links ?? [])
  const pos = useProjectStore(s => s.positions[entryKey])
  const assets = useProjectStore(s => s.model?.assets)
  const createLink = useProjectStore(s => s.createLink)

  const isSelected = useSelectionStore(s => s.selectedIds.has(entryKey))
  const setInspectorTarget = useGraphStore(s => s.setInspectorTarget)
  const problems = useValidationStore(s => s.problems)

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

    const onMove = (me: PointerEvent) => {
      connect.moveTo(screenToWorld(me.clientX, me.clientY))
    }
    const onUp = (ue: PointerEvent) => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      connect.clear()
      const el = document.elementFromPoint(ue.clientX, ue.clientY) as HTMLElement | null
      const portEl = el?.closest('[data-port][data-port-side="in"]') as HTMLElement | null
      const targetNode = portEl?.getAttribute('data-node-id')
      if (targetNode) createLink(entryKey, targetNode, portId)
    }
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
  }, [entryKey, createLink])

  if (!entry || !pos) return null

  const meta = ROLE_META[entry.role === 'group' ? 'line' : entry.role]
  const layout = portLayout(entry, links)
  const minH = Math.max(96, portsHeight(layout) + 12)

  const myProblems = problemsForEntry(problems, entryKey)
  const errCount = myProblems.filter(p => p.severity === 'error').length
  const warnCount = myProblems.filter(p => p.severity === 'warning').length

  const primaryField = entry.fields.find(f => f.title === 'DialogueText' || f.title === 'MenuText') ?? entry.fields[0]
  const bodyText = primaryField?.value?.trim()

  const speakerName = (() => {
    if (entry.speaker_module === undefined || entry.speaker_ref === undefined) return null
    const a = assets?.[key(entry.speaker_module, entry.speaker_ref)]
    if (!a) return `${entry.speaker_module}:${entry.speaker_ref}`
    const dn = a.fields.find(f => f.title === 'DisplayName')?.value
    return dn || a.external_id || `${a.type} ${a.id}`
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
    >
      {/* input port */}
      <div
        data-port=""
        data-port-side="in"
        data-port-id="in"
        data-node-id={entryKey}
        className={`${styles.port} ${styles.portIn}`}
        title="input"
      />

      <div className={styles.header}>
        <span className={styles.roleDot} />
        <span className={styles.roleLabel}>{meta.label}</span>
        {entry.is_root && <span className={styles.rootBadge} title="Root entry">root</span>}
        {entry.is_group && <span className={styles.flag}>group</span>}
        <span className={styles.id}>#{entry.id}</span>
      </div>

      <div className={styles.body}>
        {speakerName && <span className={styles.speaker}>{speakerName}</span>}
        {bodyText
          ? <span className={styles.text}>{bodyText}</span>
          : <span className={styles.placeholder}>{meta.hint}</span>}
        {entry.check && (
          <span className={styles.check}>
            check · {entry.check.resolution} · {String(entry.check.difficulty)}
          </span>
        )}
        {entry.condition && <span className={styles.cond}>if {entry.condition}</span>}
        {entry.effect && <span className={styles.effect}>do {entry.effect}</span>}
      </div>

      {(entry.visibility !== 'show' || errCount > 0 || warnCount > 0) && (
        <div className={styles.badges}>
          {entry.visibility !== 'show' && <span className={styles.vis}>{entry.visibility}</span>}
          {errCount > 0 && <span className={styles.err} title={myProblems.filter(p => p.severity === 'error').map(p => p.message).join('\n')}>{errCount}⚠</span>}
          {warnCount > 0 && <span className={styles.warn} title={myProblems.filter(p => p.severity === 'warning').map(p => p.message).join('\n')}>{warnCount}</span>}
        </div>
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
    </div>
  )
}
