/*
 * components/Backdrop/Backdrop.tsx — a layout-file backdrop: a titled,
 * coloured box behind nodes (§5.8, editor-only, never built).
 *
 * Dragging the header moves the backdrop and the items whose centre is
 * inside it; the handles resize it. Both are written straight to the DOM
 * during the gesture and committed once (store/canvasActions.ts
 * moveBackdrop: one layout edit, one undo step) — the original editor's
 * technique. The colour is a swatch name (the library's SWATCHES; anything
 * else is layout.bad_color and drawn in the neutral colour). A click selects
 * it (the inspector edits title, colour and size); a double-click on the
 * title edits it in place.
 */

import { memo, useCallback, useState } from 'react'
import { isSwatch, type Backdrop } from '@/bdf4'
import { allItems } from '@/lib/canvasRegistry'
import { moveBackdrop } from '@/store/canvasActions'
import { edits } from '@/store/editActions'
import { useProjectStore } from '@/store/projectStore'
import { useViewStore } from '@/store/viewStore'
import { useViewerStore } from '@/store/viewerStore'
import styles from './Backdrop.module.css'
const MIN_W = 160, MIN_H = 80

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

export const BackdropView = memo(function BackdropView({ b, address, selected }: { b: Backdrop; address: string; selected: boolean }) {
  const swatch = b.color && isSwatch(b.color) ? b.color : undefined
  const style = { transform: `translate(${b.x}px, ${b.y}px)`, width: b.w, height: b.h } as React.CSSProperties
  const [editing, setEditing] = useState(false)
  const select = () => useViewStore.getState().select([b.uid], { kind: 'board', address, uid: b.uid })

  const onHeaderDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const header = e.currentTarget
    header.setPointerCapture(e.pointerId)
    const box = header.closest<HTMLElement>('[data-backdrop]')
    const zoom = useViewerStore.getState().viewport.zoom
    const sx = e.clientX, sy = e.clientY
    const inside = [...allItems()].filter(([, p]) => {
      const cx = p.x + p.w / 2, cy = p.y + Math.min(p.h, 60) / 2
      return cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h
    })
    const els = inside.map(([id, p]) => ({ id, p, el: document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(id)}"]`) }))
    let moved = false
    const onMove = (m: PointerEvent) => {
      const dx = (m.clientX - sx) / zoom, dy = (m.clientY - sy) / zoom
      if (!moved && Math.hypot(dx, dy) < 4) return
      moved = true
      if (box) box.style.transform = `translate(${b.x + dx}px, ${b.y + dy}px)`
      for (const { p, el } of els) if (el) el.style.transform = `translate(${p.x + dx}px, ${p.y + dy}px)`
    }
    const onUp = (u: PointerEvent) => {
      header.removeEventListener('pointermove', onMove)
      header.removeEventListener('pointerup', onUp)
      if (!moved) { select(); return }
      const dx = (u.clientX - sx) / zoom, dy = (u.clientY - sy) / zoom
      moveBackdrop(address, b.uid, { x: b.x + dx, y: b.y + dy, w: b.w, h: b.h }, Object.fromEntries(els.map(({ id, p }) => [id, { x: p.x + dx, y: p.y + dy }])))
    }
    header.addEventListener('pointermove', onMove)
    header.addEventListener('pointerup', onUp)
  }, [b, address]) // eslint-disable-line react-hooks/exhaustive-deps

  const onHandleDown = useCallback((e: React.PointerEvent<HTMLDivElement>, h: Handle) => {
    e.stopPropagation()
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const box = el.closest<HTMLElement>('[data-backdrop]')
    const zoom = useViewerStore.getState().viewport.zoom
    const sx = e.clientX, sy = e.clientY
    const calc = (dx: number, dy: number) => {
      let { x, y, w, h: ht } = b
      if (h.includes('e')) w = Math.max(MIN_W, b.w + dx)
      if (h.includes('s')) ht = Math.max(MIN_H, b.h + dy)
      if (h.includes('w')) { const d = Math.min(dx, b.w - MIN_W); x = b.x + d; w = b.w - d }
      if (h.includes('n')) { const d = Math.min(dy, b.h - MIN_H); y = b.y + d; ht = b.h - d }
      return { x, y, w, h: ht }
    }
    const onMove = (m: PointerEvent) => {
      const r = calc((m.clientX - sx) / zoom, (m.clientY - sy) / zoom)
      if (box) { box.style.transform = `translate(${r.x}px, ${r.y}px)`; box.style.width = `${r.w}px`; box.style.height = `${r.h}px` }
    }
    const onUp = (u: PointerEvent) => {
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      moveBackdrop(address, b.uid, calc((u.clientX - sx) / zoom, (u.clientY - sy) / zoom))
    }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
  }, [b, address])

  return (
    <div data-backdrop={b.uid} data-item-board={b.uid} className={styles.backdrop} data-swatch={swatch} data-selected={selected || undefined} style={style}>
      <div className={styles.header} onPointerDown={editing ? undefined : onHeaderDown} title="Drag to move the group; double-click to rename" onClick={e => e.stopPropagation()}
        onDoubleClick={e => { e.stopPropagation(); setEditing(true) }}>
        {editing ? (
          <input className={styles.titleInput} defaultValue={b.title ?? ''} autoFocus aria-label="backdrop title" data-testid="backdrop-title-inplace"
            onPointerDown={e => e.stopPropagation()}
            onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditing(false) }}
            onBlur={e => { const d = useProjectStore.getState().doc; if (d && e.currentTarget.value !== (b.title ?? '')) edits.setBoardItem(d, address, b.uid, { title: e.currentTarget.value }, 'Rename backdrop'); setEditing(false) }} />
        ) : <span className={styles.title}>{b.title ?? 'Backdrop'}</span>}
      </div>
      {HANDLES.map(h => <div key={h} className={`${styles.handle} ${styles[`handle_${h}`]}`} onPointerDown={e => onHandleDown(e, h)} />)}
    </div>
  )
})
