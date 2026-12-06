/*
 * components/Scenario/NoteCard.tsx — a layout-file note (§5.8): free text on
 * the canvas. Draggable (one layout edit on release); a click selects it
 * (the inspector edits it), a double-click edits its text in place.
 */

import { memo, useCallback, useState } from 'react'
import type { LayoutNote } from '@/bdf4'
import { moveNote } from '@/store/canvasActions'
import { edits } from '@/store/editActions'
import { useProjectStore } from '@/store/projectStore'
import { useViewStore } from '@/store/viewStore'
import { useViewerStore } from '@/store/viewerStore'
import styles from './Scenario.module.css'

export const NoteCard = memo(function NoteCard({ note, address, selected }: { note: LayoutNote; address: string; selected: boolean }) {
  const [editing, setEditing] = useState(false)
  const onDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || editing) return
    e.stopPropagation()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const zoom = useViewerStore.getState().viewport.zoom
    const sx = e.clientX, sy = e.clientY
    let moved = false
    const onMove = (m: PointerEvent) => {
      const dx = (m.clientX - sx) / zoom, dy = (m.clientY - sy) / zoom
      if (!moved && Math.hypot(dx, dy) < 4) return
      moved = true
      el.style.transform = `translate(${note.x + dx}px, ${note.y + dy}px)`
    }
    const onUp = (u: PointerEvent) => {
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      if (moved) moveNote(address, note.uid, { x: note.x + (u.clientX - sx) / zoom, y: note.y + (u.clientY - sy) / zoom })
      else useViewStore.getState().select([note.uid], { kind: 'board', address, uid: note.uid })
    }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
  }, [note, address, editing])
  return (
    <div className={styles.note} data-note={note.uid} data-selected={selected || undefined} style={{ transform: `translate(${note.x}px, ${note.y}px)` }} onPointerDown={onDown} onClick={e => e.stopPropagation()}
      onDoubleClick={e => { e.stopPropagation(); setEditing(true) }} title="Double-click to edit">
      {editing ? (
        <textarea className={styles.noteInput} defaultValue={note.text} autoFocus aria-label="note text" rows={Math.max(2, note.text.split('\n').length + 1)}
          onPointerDown={e => e.stopPropagation()}
          onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') setEditing(false); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.blur() }}
          onBlur={e => { const d = useProjectStore.getState().doc; if (d && e.currentTarget.value !== note.text) edits.setBoardItem(d, address, note.uid, { text: e.currentTarget.value }, 'Edit note'); setEditing(false) }} />
      ) : note.text}
    </div>
  )
})
