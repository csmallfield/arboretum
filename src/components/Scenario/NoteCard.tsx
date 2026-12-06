/*
 * components/Scenario/NoteCard.tsx — a layout-file note (§5.8): free text on
 * the canvas. Draggable (one layout edit on release).
 */

import { memo, useCallback } from 'react'
import type { LayoutNote } from '@/bdf4'
import { moveNote } from '@/store/canvasActions'
import { useViewerStore } from '@/store/viewerStore'
import styles from './Scenario.module.css'

export const NoteCard = memo(function NoteCard({ note, index, address }: { note: LayoutNote; index: number; address: string }) {
  const onDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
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
      if (moved) moveNote(address, index, { x: note.x + (u.clientX - sx) / zoom, y: note.y + (u.clientY - sy) / zoom })
    }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
  }, [note, index, address])
  return <div className={styles.note} style={{ transform: `translate(${note.x}px, ${note.y}px)` }} onPointerDown={onDown} onClick={e => e.stopPropagation()}>{note.text}</div>
})
