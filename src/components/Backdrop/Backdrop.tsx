import React, { useState, useCallback, useEffect } from 'react'
import { createPortal } from 'react-dom'
import {
  useProjectStore, BACKDROP_MIN_W, BACKDROP_MIN_H, snapshotProject, NODE_W, NODE_H,
} from '@/store/projectStore'
import { useEditorSignalStore } from '@/store/editorSignalStore'
import { useLongPress } from '@/hooks/useLongPress'
import { ContextMenu } from '@/components/ContextMenu/ContextMenu'
import type { ContextMenuItem } from '@/components/ContextMenu/ContextMenu'
import { IS_TOUCH_PRIMARY } from '@/utils/isTouchPrimary'
import type { BackdropData } from '@/types/bdf'
import type { Key } from '@/types/model'
import { parseKey, key } from '@/types/model'
import styles from './Backdrop.module.css'

/*
 * Backdrop — editor-only visual grouping (design §5a). Stripped from the model
 * on export; persisted only in the x-editor namespace. Simplified hard from
 * Scriptyard's attribute-schema-driven backdrop: just title, note, colour,
 * geometry. Header drag carries the entry-nodes it contains (the same
 * imperative move-children technique useNodeDrag uses for edges), so grouping
 * stays spatial without any model relationship.
 */

const SWATCH_KEYS = [
  'amber', 'sage', 'sky', 'sand', 'violet', 'rose', 'slate', 'fog',
  'crimson', 'emerald', 'cobalt', 'gold', 'coral', 'lilac', 'teal', 'pine',
  'rust', 'mauve', 'periwinkle', 'mint', 'ochre', 'lavender', 'jade', 'wine',
]

type HandlePos = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
const HANDLES: HandlePos[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

interface BackdropProps {
  convKey: Key
  backdrop: BackdropData
  getViewerZoom: () => number
  worldRef: React.RefObject<HTMLDivElement | null>
}

export function BackdropComponent({ convKey, backdrop, getViewerZoom, worldRef }: BackdropProps) {
  const [isEditing, setIsEditing] = useState(false)
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null)
  const [isActive, setIsActive] = useState(false)

  const live = useProjectStore(s => (s.backdrops[convKey] ?? []).find(b => b.id === backdrop.id) ?? backdrop)
  const updateBackdrop = useProjectStore(s => s.updateBackdrop)
  const deleteBackdrop = useProjectStore(s => s.deleteBackdrop)
  const moveEntries = useProjectStore(s => s.moveEntries)

  const closeSignal = useEditorSignalStore(s => s.closeSignal)
  useEffect(() => { if (closeSignal > 0) setIsEditing(false) }, [closeSignal])

  useEffect(() => {
    if (!isActive && !isEditing) return
    const onDoc = (e: PointerEvent) => {
      if (isEditing) return
      const target = e.target as Element | null
      const sel = `[data-backdrop-id="${live.id}"], [data-backdrop-panel-for="${live.id}"]`
      if (target?.closest?.(sel)) return
      setIsActive(false)
    }
    document.addEventListener('pointerdown', onDoc)
    return () => document.removeEventListener('pointerdown', onDoc)
  }, [isActive, isEditing, live.id])

  /** Entry-node keys whose position falls inside this backdrop, in this conv. */
  const containedNodeIds = useCallback((): Key[] => {
    const s = useProjectStore.getState()
    if (!s.model) return []
    const { module, id: convId } = parseKey(convKey)
    const out: Key[] = []
    for (const e of Object.values(s.model.entries)) {
      if (e.module !== module || e.conversation_id !== convId) continue
      const p = s.positions[key(e.module, e.id)]
      if (!p) continue
      const cx = p.x + NODE_W / 2, cy = p.y + NODE_H / 2
      if (cx >= live.position.x && cx <= live.position.x + live.size.width &&
          cy >= live.position.y && cy <= live.position.y + live.size.height) {
        out.push(key(e.module, e.id))
      }
    }
    return out
  }, [convKey, live.position.x, live.position.y, live.size.width, live.size.height])

  const headerLongPress = useLongPress((payload) => {
    payload.cancelDrag()
    setCtxMenu({ x: payload.clientX, y: payload.clientY })
  })

  const handleHeaderPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (['BUTTON', 'INPUT', 'SELECT'].includes(target.tagName)) return
    setIsActive(true)
    e.nativeEvent.stopImmediatePropagation()
    e.stopPropagation()
    headerLongPress.onPointerDown(e)

    const headerEl = e.currentTarget
    headerEl.setPointerCapture(e.pointerId)
    const backdropEl = headerEl.closest('[data-backdrop-id]') as HTMLElement | null
    const zoom = getViewerZoom()
    const startX = e.clientX, startY = e.clientY
    const startBX = live.position.x, startBY = live.position.y

    const ids = containedNodeIds()
    const startPos = new Map<Key, { x: number; y: number }>()
    const stPositions = useProjectStore.getState().positions
    for (const id of ids) if (stPositions[id]) startPos.set(id, { ...stPositions[id] })

    let dragging = false
    const onMove = (me: PointerEvent) => {
      const dx = (me.clientX - startX) / zoom
      const dy = (me.clientY - startY) / zoom
      if (!dragging && Math.hypot(dx, dy) < 4) return
      dragging = true
      if (backdropEl) backdropEl.style.transform = `translate(${startBX + dx}px, ${startBY + dy}px)`
      for (const [id, sp] of startPos) {
        const el = document.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`)
        if (el) el.style.transform = `translate(${sp.x + dx}px, ${sp.y + dy}px)`
      }
    }
    const onUp = (ue: PointerEvent) => {
      headerEl.removeEventListener('pointermove', onMove)
      headerEl.removeEventListener('pointerup', onUp)
      if (!dragging) return
      const dx = (ue.clientX - startX) / zoom
      const dy = (ue.clientY - startY) / zoom
      snapshotProject()
      updateBackdrop(convKey, live.id, { position: { x: startBX + dx, y: startBY + dy } })
      if (startPos.size) {
        moveEntries([...startPos.entries()].map(([id, sp]) => ({ key: id, pos: { x: sp.x + dx, y: sp.y + dy } })))
      }
    }
    headerEl.addEventListener('pointermove', onMove)
    headerEl.addEventListener('pointerup', onUp)
  }, [live, convKey, getViewerZoom, updateBackdrop, moveEntries, containedNodeIds, headerLongPress])

  const handleResizePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>, pos: HandlePos) => {
    setIsActive(true)
    e.nativeEvent.stopImmediatePropagation()
    e.stopPropagation()
    e.preventDefault()
    const handleEl = e.currentTarget
    handleEl.setPointerCapture(e.pointerId)
    const backdropEl = handleEl.closest('[data-backdrop-id]') as HTMLElement | null
    const zoom = getViewerZoom()
    const startX = e.clientX, startY = e.clientY
    const origX = live.position.x, origY = live.position.y
    const origW = live.size.width, origH = live.size.height

    const calc = (dx: number, dy: number) => {
      let newX = origX, newY = origY, newW = origW, newH = origH
      if (pos.includes('e')) newW = Math.max(BACKDROP_MIN_W, origW + dx)
      if (pos.includes('s')) newH = Math.max(BACKDROP_MIN_H, origH + dy)
      if (pos.includes('w')) { const d = Math.min(dx, origW - BACKDROP_MIN_W); newX = origX + d; newW = origW - d }
      if (pos.includes('n')) { const d = Math.min(dy, origH - BACKDROP_MIN_H); newY = origY + d; newH = origH - d }
      return { newX, newY, newW, newH }
    }
    const onMove = (me: PointerEvent) => {
      const { newX, newY, newW, newH } = calc((me.clientX - startX) / zoom, (me.clientY - startY) / zoom)
      if (backdropEl) {
        backdropEl.style.transform = `translate(${newX}px, ${newY}px)`
        backdropEl.style.width = `${newW}px`
        backdropEl.style.height = `${newH}px`
      }
    }
    const onUp = (ue: PointerEvent) => {
      handleEl.removeEventListener('pointermove', onMove)
      handleEl.removeEventListener('pointerup', onUp)
      const { newX, newY, newW, newH } = calc((ue.clientX - startX) / zoom, (ue.clientY - startY) / zoom)
      snapshotProject()
      updateBackdrop(convKey, live.id, { position: { x: newX, y: newY }, size: { width: newW, height: newH } })
    }
    handleEl.addEventListener('pointermove', onMove)
    handleEl.addEventListener('pointerup', onUp)
  }, [live, convKey, getViewerZoom, updateBackdrop])

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation()
    setIsActive(true)
    setCtxMenu({ x: e.clientX, y: e.clientY })
  }, [])

  const ctxItems: ContextMenuItem[] = [
    { label: 'Edit group', onClick: () => setIsEditing(v => !v) },
    { label: 'Delete backdrop', danger: true, divider: true, onClick: () => deleteBackdrop(convKey, live.id) },
  ]

  const panelLeft = live.position.x + live.size.width + 8
  const panelTop = live.position.y
  const isShownActive = isActive || isEditing

  return (
    <>
      <div
        data-backdrop-id={live.id}
        className={styles.backdrop}
        data-swatch={live.color}
        data-active={isShownActive ? 'true' : undefined}
        style={{
          transform: `translate(${live.position.x}px, ${live.position.y}px)`,
          width: live.size.width, height: live.size.height,
        }}
      >
        <div className={styles.header} onPointerDown={handleHeaderPointerDown} onContextMenu={handleContextMenu}>
          <span className={styles.title}>{live.title}</span>
          {!isEditing && (
            <button className={styles.iconBtn}
              onPointerDown={e => { e.stopPropagation(); e.preventDefault(); setIsEditing(true) }}
              title="Edit">✎</button>
          )}
        </div>
        {live.note && !isEditing && <div className={styles.noteDisplay}>{live.note}</div>}

        {HANDLES.map(pos => (
          <div key={pos} className={`${styles.handle} ${styles[`handle_${pos}`]}`}
            onPointerDown={e => handleResizePointerDown(e, pos)} />
        ))}
      </div>

      {isEditing && worldRef.current && createPortal(
        <div
          className={styles.editPanel}
          data-backdrop-panel-for={live.id}
          style={{ position: 'absolute', left: panelLeft, top: panelTop, zIndex: 9000 }}
          onPointerDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
        >
          <div className={styles.panelHeader}>
            <span className={styles.panelTitle}>{live.title}</span>
            <button className={styles.panelClose}
              onPointerDown={e => { e.stopPropagation(); e.preventDefault(); setIsEditing(false) }}>×</button>
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Title</label>
            <input className={styles.input} value={live.title}
              onFocus={() => snapshotProject()}
              onChange={e => updateBackdrop(convKey, live.id, { title: e.target.value })}
              autoFocus={!IS_TOUCH_PRIMARY} />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Note</label>
            <textarea className={styles.textarea} value={live.note}
              onFocus={() => snapshotProject()}
              onChange={e => updateBackdrop(convKey, live.id, { note: e.target.value })}
              placeholder="Add a note…" rows={2} />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Color</label>
            <div className={styles.swatches}>
              {SWATCH_KEYS.map(sw => (
                <div key={sw} role="button"
                  className={`${styles.swatch} ${live.color === sw ? styles.swatchActive : ''}`}
                  style={{ '--dot': `var(--swatch-${sw})` } as React.CSSProperties}
                  onPointerDown={e => { e.stopPropagation(); e.preventDefault(); snapshotProject(); updateBackdrop(convKey, live.id, { color: sw }) }}
                  title={sw} />
              ))}
            </div>
          </div>
        </div>,
        worldRef.current
      )}

      {ctxMenu && <ContextMenu x={ctxMenu.x} y={ctxMenu.y} items={ctxItems} onClose={() => setCtxMenu(null)} />}
    </>
  )
}
