import { useEffect, useRef, useState } from 'react'
import type React from 'react'
import styles from './ExpressionInput.module.css'

interface Props {
  value: string
  onCommit: (v: string) => void
  suggestions: string[]
  placeholder?: string
}

/**
 * A single-name field (e.g. the Set node's variable) with the same autocomplete
 * feel as ExpressionInput: the menu highlights its first match as you type, so
 * Enter or Tab accepts it even when it's the only option; arrows move, Escape
 * closes, a click picks. It replaces a native <datalist>, whose Enter does
 * nothing until you arrow into the list. Focusing an empty field lists every
 * name (nothing highlighted, so a stray Enter doesn't pick one).
 *
 * Buffered like the inspector's other text inputs: commits on blur, Enter, or a
 * pick — one undo step per edit, not one per keystroke.
 */
export function NameInput({ value, onCommit, suggestions, placeholder }: Props) {
  const [local, setLocal] = useState(value)
  const [menu, setMenu] = useState<{ matches: string[]; active: number } | null>(null)
  const editing = useRef(false)

  useEffect(() => { if (!editing.current) setLocal(value) }, [value])

  const compute = (text: string): { matches: string[]; active: number } | null => {
    const t = text.trim().toLowerCase()
    if (!t) return suggestions.length ? { matches: suggestions.slice(0, 50), active: -1 } : null
    const pool = suggestions.filter(s => s.toLowerCase() !== t)
    // prefix matches first, then anywhere-in-name (so `gold` finds `party.gold`)
    const matches = [
      ...pool.filter(s => s.toLowerCase().startsWith(t)),
      ...pool.filter(s => !s.toLowerCase().startsWith(t) && s.toLowerCase().includes(t)),
    ].slice(0, 8)
    return matches.length ? { matches, active: 0 } : null
  }

  const commitValue = (v: string) => {
    editing.current = false
    setMenu(null)
    if (v !== value) onCommit(v)
  }

  const choose = (s: string) => { setLocal(s); commitValue(s) }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (menu && e.key === 'ArrowDown') { e.preventDefault(); setMenu({ ...menu, active: Math.min(menu.active + 1, menu.matches.length - 1) }); return }
    if (menu && e.key === 'ArrowUp') { e.preventDefault(); setMenu({ ...menu, active: Math.max(menu.active - 1, 0) }); return }
    if (menu && e.key === 'Escape') { e.preventDefault(); setMenu(null); return }
    if (menu && menu.active >= 0 && (e.key === 'Enter' || e.key === 'Tab')) { e.preventDefault(); choose(menu.matches[menu.active]); return }
    if (e.key === 'Enter') { e.preventDefault(); commitValue(local) }
  }

  return (
    <div className={styles.wrap}>
      <input className={styles.input} value={local} placeholder={placeholder} spellCheck={false}
        onFocus={() => { editing.current = true; setMenu(compute(local)) }}
        onChange={e => { editing.current = true; setLocal(e.target.value); setMenu(compute(e.target.value)) }}
        onKeyDown={onKeyDown}
        onBlur={() => commitValue(local)} />
      {menu && (
        <ul className={styles.menu}>
          {menu.matches.map((m, i) => (
            <li key={m}
              className={`${styles.item} ${i === menu.active ? styles.active : ''}`}
              onMouseDown={e => { e.preventDefault(); choose(m) }}
              onMouseEnter={() => setMenu({ ...menu, active: i })}>
              {m}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
