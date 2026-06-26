import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { ENTRY_ROLES, ROLE_META } from '@/types/model'
import type { Role } from '@/types/model'
import styles from './TabMenu.module.css'

/*
 * TabMenu — spotlight-style quick create, ported from Scriptyard and re-pointed
 * at the seven entry roles (design §8) instead of card/backdrop types. Tab on
 * empty canvas opens it at the cursor; type to filter, Enter/click to create
 * the entry at the cursor's world position.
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

type TabItem = Role | 'backdrop'

interface TabMenuProps {
  worldX: number
  worldY: number
  screenX: number
  screenY: number
  onClose: () => void
  onPick: (role: Role, wx: number, wy: number) => void
  onPickBackdrop: (wx: number, wy: number) => void
}

export function TabMenu({ worldX, worldY, screenX, screenY, onClose, onPick, onPickBackdrop }: TabMenuProps) {
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  const labelOf = (it: TabItem) => it === 'backdrop' ? 'Backdrop' : ROLE_META[it].label
  const hintOf = (it: TabItem) => it === 'backdrop' ? 'A labelled box to group nodes' : ROLE_META[it].hint
  const groupOf = (it: TabItem) => it === 'backdrop' ? 'box' : ROLE_META[it].group

  const filtered = useMemo<TabItem[]>(() => {
    const q = query.trim().toLowerCase()
    const all: TabItem[] = [...ENTRY_ROLES, 'backdrop']
    if (!q) return all
    return all.filter(r => labelOf(r).toLowerCase().startsWith(q) || hintOf(r).toLowerCase().includes(q))
  }, [query])

  useEffect(() => setActiveIdx(0), [filtered])
  useEffect(() => { requestAnimationFrame(() => inputRef.current?.focus()) }, [])
  useEffect(() => { (listRef.current?.children[activeIdx] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' }) }, [activeIdx])

  const commit = useCallback((it: TabItem) => {
    if (it === 'backdrop') onPickBackdrop(worldX, worldY)
    else onPick(it, worldX, worldY)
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
            <input ref={inputRef} className={styles.input} placeholder="Search entry role…" value={query}
              onChange={e => setQuery(e.target.value)} onKeyDown={handleKeyDown} aria-autocomplete="list" spellCheck={false} />
            <kbd className={styles.hint}>Esc to close</kbd>
          </div>
          {filtered.length === 0 ? (
            <div className={styles.empty}>No matches for "{query}"</div>
          ) : (
            <ul ref={listRef} className={styles.list} role="listbox">
              {filtered.map((role, idx) => (
                <li key={role}
                  className={`${styles.item} ${idx === activeIdx ? styles.active : ''}`}
                  role="option" aria-selected={idx === activeIdx}
                  onPointerDown={e => { e.preventDefault(); commit(role) }}
                  onPointerEnter={() => setActiveIdx(idx)}>
                  <span className={`${styles.badge} ${styles.badge_card}`}>{groupOf(role)}</span>
                  <span className={styles.label}>{labelOf(role)}</span>
                  <span className={styles.roleHint}>{hintOf(role)}</span>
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
