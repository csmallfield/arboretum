import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useProjectStore } from '@/store/projectStore'
import { resolveNodeKinds } from '@/lib/nodeKinds'
import type { NodeKind } from '@/lib/nodeKinds'
import type { Role } from '@/types/model'
import styles from './TabMenu.module.css'

/*
 * TabMenu — spotlight-style quick create. Lists the active template's node
 * ARCHETYPES (template 1 by default), not raw roles; advanced flow archetypes
 * are omitted (use the inspector Type dropdown for those). Tab on empty canvas
 * opens it at the cursor; type to filter, Enter/click to create at the cursor.
 */

const MENU_W = 360
const MENU_H = 420

function MenuPositioned({ screenX, screenY, children }: { screenX: number; screenY: number; children: React.ReactNode }) {
  const PAD = 12
  const vw = window.innerWidth, vh = window.innerHeight
  let left = screenX + 8, top = screenY + 8
  if (left + MENU_W + PAD > vw) left = screenX - MENU_W - 8
  if (top + MENU_H + PAD > vh) top = screenY - MENU_H - 8
  left = Math.max(PAD, Math.min(left, vw - MENU_W - PAD))
  top = Math.max(PAD, Math.min(top, vh - PAD))
  return <div style={{ position: 'absolute', left, top, width: MENU_W }} role="dialog" aria-label="Create entry">{children}</div>
}

type TabItem = NodeKind | 'backdrop'

interface TabMenuProps {
  worldX: number
  worldY: number
  screenX: number
  screenY: number
  onClose: () => void
  onPick: (role: Role, wx: number, wy: number, kindId?: string) => void
  onPickBackdrop: (wx: number, wy: number) => void
}

export function TabMenu({ worldX, worldY, screenX, screenY, onClose, onPick, onPickBackdrop }: TabMenuProps) {
  const model = useProjectStore(s => s.model)
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  const kinds = useMemo(() => model ? resolveNodeKinds(model).filter(k => !k.advanced) : [], [model])
  const labelOf = (it: TabItem) => it === 'backdrop' ? 'Backdrop' : it.label
  const hintOf = (it: TabItem) => it === 'backdrop' ? 'A labelled box to group nodes' : it.hint
  const groupOf = (it: TabItem) => it === 'backdrop' ? 'box' : it.group

  const filtered = useMemo<TabItem[]>(() => {
    const q = query.trim().toLowerCase()
    const all: TabItem[] = [...kinds, 'backdrop']
    if (!q) return all
    return all.filter(r => labelOf(r).toLowerCase().startsWith(q) || hintOf(r).toLowerCase().includes(q))
  }, [query, kinds])

  useEffect(() => setActiveIdx(0), [filtered])
  useEffect(() => { requestAnimationFrame(() => inputRef.current?.focus()) }, [])
  useEffect(() => { (listRef.current?.children[activeIdx] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' }) }, [activeIdx])

  const commit = useCallback((it: TabItem) => {
    if (it === 'backdrop') onPickBackdrop(worldX, worldY)
    else onPick(it.role, worldX, worldY, it.id)
    onClose()
  }, [onPick, onPickBackdrop, worldX, worldY, onClose])

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'Escape': e.preventDefault(); onClose(); break
      case 'ArrowDown': e.preventDefault(); setActiveIdx(i => Math.min(i + 1, filtered.length - 1)); break
      case 'ArrowUp': e.preventDefault(); setActiveIdx(i => Math.max(i - 1, 0)); break
      case 'Enter': case 'Tab': e.preventDefault(); if (filtered[activeIdx]) commit(filtered[activeIdx]); break
    }
  }, [filtered, activeIdx, commit, onClose])

  return createPortal(
    <div className={styles.overlay} onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <MenuPositioned screenX={screenX} screenY={screenY}>
        <div className={styles.menuBox}>
          <div className={styles.searchRow}>
            <span className={styles.tabIcon}>⊞</span>
            <input ref={inputRef} className={styles.input} placeholder="Search node type…" value={query}
              onChange={e => setQuery(e.target.value)} onKeyDown={handleKeyDown} aria-autocomplete="list" spellCheck={false} />
            <kbd className={styles.hint}>Esc to close</kbd>
          </div>
          {filtered.length === 0 ? (
            <div className={styles.empty}>No matches for "{query}"</div>
          ) : (
            <ul ref={listRef} className={styles.list} role="listbox">
              {filtered.map((it, idx) => (
                <li key={it === 'backdrop' ? 'backdrop' : it.id}
                  className={`${styles.item} ${idx === activeIdx ? styles.active : ''}`}
                  role="option" aria-selected={idx === activeIdx}
                  onPointerDown={e => { e.preventDefault(); commit(it) }}
                  onPointerEnter={() => setActiveIdx(idx)}>
                  <span className={`${styles.badge} ${styles.badge_card}`}>{groupOf(it)}</span>
                  <span className={styles.label}>{labelOf(it)}</span>
                  <span className={styles.roleHint}>{hintOf(it)}</span>
                  {idx === activeIdx && <span className={styles.enterHint}>↵</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </MenuPositioned>
    </div>,
    document.body
  )
}
