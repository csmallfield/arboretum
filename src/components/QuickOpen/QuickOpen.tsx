/*
 * components/QuickOpen/QuickOpen.tsx — spotlight-style search over the
 * project (Tab on the canvas, or Ctrl/Cmd+K): conversations, nodes by their
 * text, variables, entities, rules. Type to filter; ↑/↓ and Enter, or click,
 * to go there. The original editor's Tab menu shell, re-pointed: phase 2
 * adds "create node" items to the same list.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { linesOf } from '@/bdf4/sites'
import { useProject } from '@/hooks/useProject'
import { useViewStore } from '@/store/viewStore'
import styles from './QuickOpen.module.css'

interface Entry { key: string; badge: string; label: string; hint: string; go: () => void }

const MAX = 60

export function QuickOpen({ onClose }: { onClose: () => void }) {
  const project = useProject()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  const all = useMemo<Entry[]>(() => {
    if (!project) return []
    const view = useViewStore.getState()
    const out: Entry[] = []
    for (const c of project.conversations) out.push({ key: `c:${c.address}`, badge: c.file.kind ?? 'scene', label: c.address, hint: c.file.title ?? '', go: () => view.open(c.address) })
    for (const c of project.conversations) {
      for (const { line, node } of linesOf(c.file)) out.push({ key: `l:${line.uid}`, badge: 'line', label: line.text, hint: c.address, go: () => view.open(c.address, node.uid) })
    }
    for (const n of project.schema.variables.keys()) out.push({ key: `v:${n}`, badge: 'var', label: n, hint: project.schema.variables.get(n)!.decl.type, go: () => view.inspect({ kind: 'schema', section: 'variables', name: n }) })
    for (const [id, e] of project.entities.entries) out.push({ key: `e:${id}`, badge: 'entity', label: id, hint: String(e.decl.fields?.name ?? e.decl.type), go: () => view.inspect({ kind: 'entity', id }) })
    for (const n of project.schema.rules.keys()) out.push({ key: `r:${n}`, badge: 'rule', label: n, hint: project.schema.rules.get(n)!.decl.returns, go: () => view.inspect({ kind: 'rule', name: n }) })
    for (const n of project.schema.commands.keys()) out.push({ key: `k:${n}`, badge: 'command', label: n, hint: (project.schema.commands.get(n)!.decl.args ?? []).map(a => a.name).join(', '), go: () => view.openDoc('commands', n) })
    for (const n of project.schema.functions.keys()) out.push({ key: `f:${n}`, badge: 'function', label: n, hint: project.schema.functions.get(n)!.decl.returns, go: () => view.openDoc('functions', n) })
    for (const n of project.schema.enums.keys()) out.push({ key: `n:${n}`, badge: 'enum', label: n, hint: project.schema.enums.get(n)!.decl.members.join(' '), go: () => view.openDoc('enums', n) })
    for (const n of project.schema.types.keys()) out.push({ key: `t:${n}`, badge: 'type', label: n, hint: 'entity type', go: () => view.openDoc('types', n) })
    for (const n of project.schema.checkModels.keys()) out.push({ key: `m:${n}`, badge: 'model', label: n, hint: project.schema.checkModels.get(n)!.decl.outcomes.join('/'), go: () => view.openDoc('checkModels', n) })
    return out
  }, [project])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q ? all.filter(e => e.label.toLowerCase().includes(q) || e.hint.toLowerCase().includes(q)) : all.filter(e => e.badge !== 'line')
    return list.slice(0, MAX)
  }, [query, all])

  useEffect(() => setActive(0), [filtered])
  useEffect(() => { requestAnimationFrame(() => inputRef.current?.focus()) }, [])
  useEffect(() => { (listRef.current?.children[active] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' }) }, [active])

  const commit = useCallback((e: Entry) => { e.go(); onClose() }, [onClose])
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(i + 1, filtered.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); if (filtered[active]) commit(filtered[active]) }
  }

  return createPortal(
    <div className={styles.overlay} onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={styles.menuBox} role="dialog" aria-label="Search the project">
        <div className={styles.searchRow}>
          <span className={styles.tabIcon}>⌕</span>
          <input ref={inputRef} className={styles.input} placeholder="Go to a conversation, line, variable, entity, rule, command…" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={onKey} spellCheck={false} />
          <kbd className={styles.hint}>Esc</kbd>
        </div>
        {filtered.length === 0 ? <div className={styles.empty}>No matches for “{query}”</div> : (
          <ul ref={listRef} className={styles.list} role="listbox">
            {filtered.map((e, i) => (
              <li key={e.key} className={`${styles.item} ${i === active ? styles.active : ''}`} role="option" aria-selected={i === active}
                onPointerDown={ev => { ev.preventDefault(); commit(e) }} onPointerEnter={() => setActive(i)}>
                <span className={styles.badge}>{e.badge}</span>
                <span className={styles.label}>{e.label}</span>
                <span className={styles.roleHint}>{e.hint}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>,
    document.body,
  )
}
