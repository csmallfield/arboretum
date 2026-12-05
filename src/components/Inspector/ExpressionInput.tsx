import { useEffect, useRef, useState } from 'react'
import type React from 'react'
import { BUILTIN_BY_NAME } from '@/lib/builtins'
import { tryParseExpression, tryParseEffect } from '@/lib/expr'
import styles from './ExpressionInput.module.css'

interface Props {
  value: string
  onCommit: (v: string) => void
  suggestions: string[]
  placeholder?: string
  multiline?: boolean
  /** which grammar to check as you type; defaults to effect when multiline */
  mode?: 'condition' | 'effect'
}

/** Live syntax check — null when the text parses (or is empty). */
function syntaxError(text: string, mode: 'condition' | 'effect'): string | null {
  if (!text.trim()) return null
  const r = mode === 'effect' ? tryParseEffect(text) : tryParseExpression(text)
  return r.ok ? null : r.error.message
}

/**
 * A condition/effect text field with token autocomplete over declared variables
 * and engine functions. Project names rank first; engine functions follow,
 * tagged, and insert with their opening bracket. Syntax is checked as you type. Commits on blur (snapshot boundary), like Buffered. Suggestions
 * match the [\w.] token ending at the caret, so `flag.gr` offers `flag.greeted`.
 */
export function ExpressionInput({ value, onCommit, suggestions, placeholder, multiline, mode }: Props) {
  const grammar = mode ?? (multiline ? 'effect' : 'condition')
  const [local, setLocal] = useState(value)
  const [menu, setMenu] = useState<{ start: number; end: number; matches: string[]; active: number } | null>(null)
  const ref = useRef<(HTMLInputElement & HTMLTextAreaElement) | null>(null)
  const editing = useRef(false)

  useEffect(() => { if (!editing.current) setLocal(value) }, [value])

  const compute = (text: string, caret: number) => {
    let start = caret
    while (start > 0 && /[\w.]/.test(text[start - 1])) start--
    const token = text.slice(start, caret)
    if (token.length < 1) return null
    const t = token.toLowerCase()
    const hit = suggestions.filter(s => s.toLowerCase().startsWith(t) && s.toLowerCase() !== t)
    // project names first, engine functions after — so a function never
    // shadows a variable the author is reaching for
    const matches = [...hit.filter(s => !BUILTIN_BY_NAME[s]), ...hit.filter(s => BUILTIN_BY_NAME[s])].slice(0, 8)
    return matches.length ? { start, end: caret, matches, active: 0 } : null
  }

  const onChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    editing.current = true
    const text = e.target.value
    setLocal(text)
    setMenu(compute(text, e.target.selectionStart ?? text.length))
  }

  const choose = (s: string) => {
    if (!menu) return
    if (BUILTIN_BY_NAME[s] && local[menu.end] !== '(') s = `${s}(`
    const next = local.slice(0, menu.start) + s + local.slice(menu.end)
    setLocal(next)
    setMenu(null)
    requestAnimationFrame(() => {
      const el = ref.current
      if (el) { const pos = menu.start + s.length; el.focus(); el.setSelectionRange(pos, pos) }
    })
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!menu) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setMenu({ ...menu, active: Math.min(menu.active + 1, menu.matches.length - 1) }) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setMenu({ ...menu, active: Math.max(menu.active - 1, 0) }) }
    else if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); choose(menu.matches[menu.active]) }
    else if (e.key === 'Escape') { e.preventDefault(); setMenu(null) }
  }

  const commit = () => { editing.current = false; setMenu(null); if (local !== value) onCommit(local) }

  const shared = {
    ref: ref as React.Ref<HTMLInputElement & HTMLTextAreaElement>,
    className: styles.input,
    value: local,
    placeholder,
    spellCheck: false as const,
    onChange,
    onKeyDown,
    onBlur: commit,
  }

  const error = syntaxError(local, grammar)

  return (
    <div className={styles.wrap}>
      {multiline ? <textarea {...shared} rows={2} aria-invalid={!!error} /> : <input {...shared} aria-invalid={!!error} />}
      {menu && (
        <ul className={styles.menu}>
          {menu.matches.map((m, i) => (
            <li key={m}
              className={`${styles.item} ${i === menu.active ? styles.active : ''}`}
              onMouseDown={e => { e.preventDefault(); choose(m) }}
              onMouseEnter={() => setMenu({ ...menu, active: i })}
              title={BUILTIN_BY_NAME[m]?.doc}>
              {BUILTIN_BY_NAME[m] ? <>{BUILTIN_BY_NAME[m].signature}<span className={styles.tag}>engine</span></> : m}
            </li>
          ))}
        </ul>
      )}
      {error && !menu && <div className={styles.error} role="alert">{error}</div>}
    </div>
  )
}
