/*
 * components/Canvas/AddNodeMenu.tsx — "add a node here": the eight node
 * types (and a note, a backdrop, a scenario), searchable, keyboard-driven.
 * Opened by Tab, by a double-click on empty canvas, by the canvas context
 * menu, and by dropping a dragged wire into empty space (the node it
 * creates is then wired from that port). Also the palette strip on the
 * canvas's left edge, which creates with a click or a drag.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { screenToWorld as screenWorld } from '@/lib/viewportMath'
import { useViewStore, type AddMenu } from '@/store/viewStore'
import { createAt, ITEMS, type AddItem as Item } from './create'
import styles from './Canvas.module.css'

export function AddNodeMenu({ menu }: { menu: AddMenu }) {
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const items = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (s ? ITEMS.filter(i => i.label.toLowerCase().startsWith(s) || i.label.toLowerCase().includes(s) || i.hint.toLowerCase().includes(s)) : ITEMS)
      .filter(i => !menu.connect || !['note', 'backdrop'].includes(i.key))
  }, [q, menu.connect])
  const close = () => useViewStore.getState().openAddMenu(null)
  const pick = (i: Item) => { close(); createAt(i.key, menu.world, menu.connect) }
  useEffect(() => setActive(0), [q])
  // keep the menu on screen
  const [pos, setPos] = useState({ left: menu.x, top: menu.y })
  useEffect(() => {
    const r = box.current?.getBoundingClientRect()
    if (!r) return
    setPos({ left: Math.min(menu.x, window.innerWidth - r.width - 8), top: Math.min(menu.y, window.innerHeight - r.height - 8) })
  }, [menu.x, menu.y])
  return createPortal(
    <div className={styles.menuOverlay} onPointerDown={e => { if (e.target === e.currentTarget) close() }}>
      <div ref={box} className={styles.addMenu} style={pos} role="dialog" aria-label="Add a node" data-testid="add-menu">
        <input
          className={styles.addSearch} autoFocus placeholder={menu.connect ? 'Add a node wired from this port…' : 'Add a node…'} value={q} data-testid="add-menu-search"
          onChange={e => setQ(e.target.value)}
          onKeyDown={e => {
            e.stopPropagation()
            if (e.key === 'Escape') close()
            else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(i + 1, items.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(i - 1, 0)) }
            else if ((e.key === 'Enter' || e.key === 'Tab') && items[active]) { e.preventDefault(); pick(items[active]) }
          }}
        />
        <ul className={styles.addList} role="listbox">
          {items.map((i, n) => (
            <li key={i.key} role="option" aria-selected={n === active} className={n === active ? styles.addActive : undefined} data-type={i.key}
              onPointerDown={e => { e.preventDefault(); pick(i) }} onPointerEnter={() => setActive(n)}>
              <span className={styles.addDot} style={{ background: `var(--swatch-${i.swatch})` }} />
              <span className={styles.addLabel}>{i.label}</span>
              <span className={styles.addHint}>{i.hint}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body,
  )
}

/** The palette: one button per node type on the canvas's left edge; click adds (auto-connected), drag drops one where it lands. */
export function Palette() {
  return (
    <div className={styles.palette} role="toolbar" aria-label="Add a node" data-testid="palette" onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
      {ITEMS.map(i => (
        <button key={i.key} className={styles.paletteButton} title={`${i.label} — ${i.hint} (click: add, wired from the selection; drag: place)`} aria-label={`Add ${i.label}`} data-type={i.key}
          draggable onDragStart={e => { e.dataTransfer.setData('application/x-bdf-node', i.key); e.dataTransfer.effectAllowed = 'copy' }}
          onClick={e => { e.stopPropagation(); const world = centreWorld(); createAt(i.key, world, undefined) }}>
          <span className={styles.addDot} style={{ background: `var(--swatch-${i.swatch})` }} />
          <span className={styles.paletteLabel}>{i.label}</span>
        </button>
      ))}
    </div>
  )
}

function centreWorld() {
  const el = document.querySelector<HTMLElement>('[data-testid="canvas"]')
  const r = el?.getBoundingClientRect()
  return r ? screenWorld(r.left + r.width / 2 - 140, r.top + r.height / 2 - 60) : { x: 0, y: 0 }
}

