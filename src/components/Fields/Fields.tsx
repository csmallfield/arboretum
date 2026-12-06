/*
 * components/Fields/Fields.tsx — the small typed field components every
 * editor surface is built from: an expression and a text field bound to a
 * member of a conversation file (scope, expected type and diagnostics come
 * from the library for that member's path), a plain text input, a number,
 * a choice among values, a toggle, tags from the declared namespaces, and a
 * searchable picker. Each commits through a callback; the caller turns that
 * into one edit (store/editActions.ts → editor/doc/edits.ts).
 *
 * Typing is committed when it pauses (and on blur, undo, save, playtest:
 * lib/pendingEdits) and coalesced into one undo step per field (the caller
 * passes a coalescing key); leaving the field ends the burst.
 */

import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { expectedAt, fieldScope, previewText, type Diagnostic, type EntityView, type Expected, type JsonScalar } from '@/bdf4'
import { useDiagnosticIndex, useDoc } from '@/hooks/useProject'
import { usePlayStore } from '@/store/playStore'
import { useProjectStore } from '@/store/projectStore'
import { registerPendingEdit } from '@/lib/pendingEdits'
import { CodeField } from './CodeField'
import styles from './Fields.module.css'

/** Diagnostics of a conversation file at exactly `path` (what the validator says about this member). */
function useDiagnosticsAt(file: string | undefined, path: string): Diagnostic[] {
  const diag = useDiagnosticIndex()
  return useMemo(() => (file ? (diag?.index.byFile.get(file) ?? []).filter(d => d.path === path) : []), [diag, file, path])
}

/** Leaving a field ends its typing burst: the next edit to it is a new undo step. */
const endBurst = () => useProjectStore.getState().doc?.breakCoalescing()

interface BoundProps {
  address: string
  /** the member's path in the conversation file (nodes[3].when) */
  path: string
  value: string | undefined
  onCommit: (src: string | undefined) => void
  optional?: boolean
  label?: string
  placeholder?: string
  autoFocus?: boolean
  expected?: Expected
  testId?: string
}

/** An expression member of a conversation: checked in its own scope against the type its site expects. */
export const ExprField = memo(function ExprField(p: BoundProps & { mode?: 'live' | 'explicit'; onCancel?: () => void }) {
  const doc = useDoc()
  const conv = doc?.project.index.conversationByAddress.get(p.address)
  const file = conv?.file
  const scope = useMemo(() => (doc && file ? fieldScope(doc.project, file, p.path) : null), [doc, file, p.path])
  const expected = useMemo(() => p.expected ?? (doc && file ? expectedAt(doc.project, file, p.path) : { k: 'any' as const }), [doc, file, p.path, p.expected])
  const external = useDiagnosticsAt(conv?.path, p.path)
  return (
    <CodeField
      kind="expr" value={p.value ?? ''} scope={scope} expected={expected} optional={p.optional} mode={p.mode} onCancel={p.onCancel}
      onCommit={src => p.onCommit(src.trim() === '' && p.optional ? undefined : src)}
      project={doc?.project} home={p.address} label={p.label} placeholder={p.placeholder} autoFocus={p.autoFocus}
      external={external.map(d => ({ code: d.code, message: d.message }))} testId={p.testId} onBlur={endBurst}
    />
  )
})

/** A line text: placeholders checked and completed; a preview from Playtest's values or defaults. */
export const TextField = memo(function TextField(p: BoundProps & { mode?: 'live' | 'explicit'; onCancel?: () => void; onTab?: (shift: boolean) => void; selectOnFocus?: boolean; draftKey?: string }) {
  const doc = useDoc()
  const conv = doc?.project.index.conversationByAddress.get(p.address)
  const file = conv?.file
  const scope = useMemo(() => (doc && file ? fieldScope(doc.project, file, p.path) : null), [doc, file, p.path])
  const external = useDiagnosticsAt(conv?.path, p.path)
  const controller = usePlayStore(s => s.controller)
  usePlayStore(s => s.version)
  const valueOf = useMemo(() => {
    if (!controller) return undefined
    const vals = new Map<string, unknown>()
    try { for (const v of [...controller.variables(), ...controller.gameVariables()]) vals.set(v.key, v.value) } catch { /* no run yet */ }
    return (name: string) => vals.get(name) as string | number | boolean | undefined
  }, [controller])
  const value = p.value ?? ''
  const preview = scope && value.includes('{') ? previewText(value, scope, valueOf) : undefined
  return (
    <CodeField
      kind="text" value={value} scope={scope} onCommit={src => p.onCommit(src)} mode={p.mode} onCancel={p.onCancel} onTab={p.onTab}
      project={doc?.project} home={p.address} label={p.label} placeholder={p.placeholder} autoFocus={p.autoFocus} selectOnFocus={p.selectOnFocus}
      external={external.map(d => ({ code: d.code, message: d.message }))} preview={preview} testId={p.testId} onBlur={endBurst} draftKey={p.draftKey}
    />
  )
})

/** A plain text input committed when typing pauses (coalesced by the caller) and on blur. */
export function TextInput({ value, onCommit, placeholder, mono, label, autoFocus, onEnter, testId, validate }: {
  value: string | undefined; onCommit: (v: string) => void; placeholder?: string; mono?: boolean; label?: string; autoFocus?: boolean
  onEnter?: () => void; testId?: string; validate?: (v: string) => string | null
}) {
  const [draft, setDraft] = useState(value ?? '')
  const last = useRef(value ?? '')
  const pending = useRef<{ v: string; timer: ReturnType<typeof setTimeout>; unregister: () => void } | null>(null)
  const commitRef = useRef(onCommit)
  commitRef.current = onCommit
  const flushRef = useRef(() => {
    const q = pending.current
    if (!q) return
    pending.current = null; clearTimeout(q.timer); q.unregister()
    last.current = q.v
    commitRef.current(q.v)
  })
  const flush = flushRef.current
  useEffect(() => flush, [flush])
  const schedule = (v: string) => {
    const q = pending.current
    if (q) { clearTimeout(q.timer); q.v = v; q.timer = setTimeout(flush, 250); return }
    pending.current = { v, timer: setTimeout(flush, 250), unregister: registerPendingEdit(flush) }
  }
  useEffect(() => {
    if ((value ?? '') !== last.current) {
      const q = pending.current
      if (q) { pending.current = null; clearTimeout(q.timer); q.unregister() }
      last.current = value ?? ''; setDraft(value ?? '')
    }
  }, [value])
  const problem = validate?.(draft) ?? null
  return (
    <span className={styles.inputWrap}>
      <input
        className={`${styles.input} ${mono ? styles.mono : ''}`} value={draft} placeholder={placeholder} aria-label={label} autoFocus={autoFocus}
        data-testid={testId} aria-invalid={!!problem} data-error={problem ? '' : undefined}
        onChange={e => { setDraft(e.target.value); if (!validate?.(e.target.value)) schedule(e.target.value) }}
        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') { flush(); onEnter?.() } if (e.key === 'Escape') e.currentTarget.blur() }}
        onBlur={() => { flush(); useProjectStore.getState().doc?.breakCoalescing() }}
      />
      {problem && <span className={styles.problem}>{problem}</span>}
    </span>
  )
}

/** A rename field: edits locally, commits on Enter or blur (a rename is a refactoring, not typing). */
export function RenameInput({ value, onRename, label, testId, mono = true }: { value: string; onRename: (to: string) => boolean | void; label?: string; testId?: string; mono?: boolean }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => { if (draft !== value && draft.trim()) { if (onRename(draft.trim()) === false) setDraft(value) } else setDraft(value) }
  return (
    <input className={`${styles.input} ${mono ? styles.mono : ''}`} value={draft} aria-label={label} data-testid={testId}
      onChange={e => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setDraft(value); e.currentTarget.blur() } }} />
  )
}

export function NumberInput({ value, onCommit, placeholder, int = true, label, testId }: { value: number | undefined; onCommit: (v: number | undefined) => void; placeholder?: string; int?: boolean; label?: string; testId?: string }) {
  const [draft, setDraft] = useState(value === undefined ? '' : String(value))
  useEffect(() => setDraft(value === undefined ? '' : String(value)), [value])
  const bad = draft !== '' && (int ? !/^-?\d+$/.test(draft) : !Number.isFinite(Number(draft)))
  return (
    <input className={`${styles.input} ${styles.number}`} value={draft} placeholder={placeholder} inputMode="decimal" aria-label={label} data-testid={testId} data-error={bad ? '' : undefined}
      onChange={e => { setDraft(e.target.value); const v = e.target.value; if (v === '') onCommit(undefined); else if (int ? /^-?\d+$/.test(v) : Number.isFinite(Number(v))) onCommit(Number(v)) }}
      onKeyDown={e => e.stopPropagation()} />
  )
}

/** One of a few values; `undefined` value means the member's default (shown first). */
export function Choice<T extends string>({ value, options, onChange, defaultLabel, label, testId }: {
  value: T | undefined; options: readonly (T | { value: T; label: string })[]; onChange: (v: T | undefined) => void; defaultLabel?: string; label?: string; testId?: string
}) {
  return (
    <select className={styles.select} value={value ?? ''} aria-label={label} data-testid={testId} onChange={e => onChange((e.target.value || undefined) as T | undefined)} onKeyDown={e => e.stopPropagation()}>
      {defaultLabel !== undefined && <option value="">{defaultLabel}</option>}
      {options.map(o => (typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
    </select>
  )
}

export function Toggle({ checked, onChange, label, testId }: { checked: boolean; onChange: (v: boolean) => void; label: string; testId?: string }) {
  return (
    <label className={styles.toggle}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} data-testid={testId} onKeyDown={e => e.stopPropagation()} />
      <span>{label}</span>
    </label>
  )
}

/** Tags from the declared namespaces: chips, and an input that completes <namespace>:<tag> (or bare dispatch tags). */
export function TagsField({ tags, onChange, dispatch = false, testId }: { tags: string[] | undefined; onChange: (t: string[] | undefined) => void; dispatch?: boolean; testId?: string }) {
  const doc = useDoc()
  const all = useMemo(() => {
    const out: string[] = []
    for (const [ns, d] of doc?.project.schema.tags ?? []) {
      if (dispatch && ns === 'dispatch') out.push(...d.decl)
      if (!dispatch && ns !== 'dispatch') for (const t of d.decl) out.push(`${ns}:${t}`)
    }
    return out.sort()
  }, [doc, dispatch])
  const list = tags ?? []
  const add = (t: string) => { if (t && !list.includes(t)) onChange([...list, t]) }
  return (
    <div className={styles.tags} data-testid={testId}>
      {list.map(t => (
        <span key={t} className={styles.chip} data-unknown={!all.includes(t) || undefined}>{t}
          <button aria-label={`Remove ${t}`} onClick={() => { const next = list.filter(x => x !== t); onChange(next.length ? next : undefined) }}>×</button>
        </span>
      ))}
      <Picker items={all.filter(t => !list.includes(t)).map(t => ({ key: t, label: t }))} onPick={i => add(i.key)} placeholder={dispatch ? '+ dispatch tag' : '+ tag'} compact />
    </div>
  )
}

export interface PickItem { key: string; label: string; detail?: string; group?: string }

/** A searchable dropdown: a button that opens a filtered list (type, ↑/↓, Enter). Used for targets, speakers, variables, commands, nodes. */
export function Picker({ items, onPick, value, placeholder = 'Choose…', compact, testId, open: openProp, onClose, label }: {
  items: PickItem[]; onPick: (i: PickItem) => void; value?: string; placeholder?: string; compact?: boolean; testId?: string
  /** open it right away (a Call just created opens its target picker) */
  open?: boolean; onClose?: () => void; label?: string
}) {
  const [open, setOpen] = useState(!!openProp)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const btn = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ x: number; y: number; w: number; up: boolean } | null>(null)
  useEffect(() => { if (openProp) setOpen(true) }, [openProp])
  useEffect(() => {
    if (!open || !btn.current) return
    const r = btn.current.getBoundingClientRect()
    const up = r.bottom + 300 > window.innerHeight
    setAt({ x: Math.min(r.left, window.innerWidth - 340), y: up ? r.top : r.bottom + 2, w: Math.max(r.width, 300), up })
  }, [open])
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (s ? items.filter(i => i.label.toLowerCase().includes(s) || i.key.toLowerCase().includes(s) || i.detail?.toLowerCase().includes(s)) : items).slice(0, 200)
  }, [items, q])
  const close = () => { setOpen(false); setQ(''); onClose?.() }
  const pick = (i: PickItem) => { onPick(i); close() }
  const current = items.find(i => i.key === value)
  return (
    <>
      <button ref={btn} className={`${styles.pickerButton} ${compact ? styles.compact : ''}`} onClick={() => setOpen(o => !o)} data-testid={testId} aria-haspopup="listbox" aria-label={label}>
        <span className={value ? styles.pickerValue : styles.pickerPlaceholder}>{current?.label ?? value ?? placeholder}</span>
        {!compact && <span className={styles.caret}>▾</span>}
      </button>
      {open && at && createPortal(
        <div className={styles.pop} style={at.up ? { left: at.x, bottom: window.innerHeight - at.y, width: at.w } : { left: at.x, top: at.y, width: at.w }} onPointerDown={e => e.stopPropagation()}>
          <input
            className={styles.popSearch} autoFocus placeholder="Search…" value={q} data-testid={testId ? `${testId}-search` : undefined}
            onChange={e => { setQ(e.target.value); setActive(0) }}
            onBlur={() => setTimeout(close, 120)}
            onKeyDown={e => {
              e.stopPropagation()
              if (e.key === 'Escape') close()
              else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(i + 1, filtered.length - 1)) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(i - 1, 0)) }
              else if (e.key === 'Enter' && filtered[active]) { e.preventDefault(); pick(filtered[active]) }
            }}
          />
          <ul className={styles.popList} role="listbox">
            {filtered.length === 0 && <li className={styles.popEmpty}>No matches</li>}
            {filtered.map((i, n) => (
              <li key={i.key} role="option" aria-selected={n === active} className={n === active ? styles.popActive : undefined}
                ref={el => { if (n === active) el?.scrollIntoView({ block: 'nearest' }) }}
                onPointerDown={e => { e.preventDefault(); pick(i) }} onPointerEnter={() => setActive(n)}>
                <span className={styles.popLabel}>{i.label}</span>
                {i.detail && <span className={styles.popDetail}>{i.detail}</span>}
              </li>
            ))}
          </ul>
        </div>,
        document.body,
      )}
    </>
  )
}

/** A row with reorder handle, ↑/↓ buttons and remove (lists inside a node: options, cases, variants, actions). */
export function RowShell({ children, onUp, onDown, onRemove, title, index, onDragStart, onDropAt, testId, selected, onSelect }: {
  children: React.ReactNode; onUp?: () => void; onDown?: () => void; onRemove?: () => void; title: React.ReactNode; index: number
  onDragStart?: (i: number) => void; onDropAt?: (i: number) => void; testId?: string; selected?: boolean; onSelect?: () => void
}) {
  return (
    <div className={styles.row} data-testid={testId} data-selected={selected || undefined}
      onDragOver={e => { if (onDropAt) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
      onDrop={e => { e.preventDefault(); onDropAt?.(index) }}
      onKeyDown={e => {
        if (e.altKey && e.key === 'ArrowUp' && onUp) { e.preventDefault(); e.stopPropagation(); onUp() }
        if (e.altKey && e.key === 'ArrowDown' && onDown) { e.preventDefault(); e.stopPropagation(); onDown() }
      }}
      onClick={onSelect}>
      <div className={styles.rowHead}>
        <span className={styles.handle} draggable={!!onDragStart} onDragStart={e => { e.dataTransfer.setData('text/plain', String(index)); onDragStart?.(index) }} title="Drag to reorder (or Alt+↑/↓)" aria-hidden="true">⋮⋮</span>
        <span className={styles.rowTitle}>{title}</span>
        <span className={styles.rowButtons}>
          {onUp && <button onClick={e => { e.stopPropagation(); onUp() }} aria-label="Move up" title="Move up (Alt+↑)">↑</button>}
          {onDown && <button onClick={e => { e.stopPropagation(); onDown() }} aria-label="Move down" title="Move down (Alt+↓)">↓</button>}
          {onRemove && <button onClick={e => { e.stopPropagation(); onRemove() }} aria-label="Remove" title="Remove" className={styles.danger}>×</button>}
        </span>
      </div>
      {children}
    </div>
  )
}

/**
 * A typed literal (a scenario value, a mock result, an entity field): a checkbox for bool, a number for
 * int and float, a member select for an enum, an entity select for a ref, text for string. Commits JSON scalars.
 */
export function ScalarInput({ type, value, entities, enums, onCommit, label, testId }: {
  type: string; value: JsonScalar | undefined; entities: EntityView; enums: ReadonlyMap<string, { decl: { members: string[] } }>
  onCommit: (v: JsonScalar) => void; label?: string; testId?: string
}) {
  const [draft, setDraft] = useState(value === undefined ? '' : String(value))
  useEffect(() => setDraft(value === undefined ? '' : String(value)), [value])
  if (type === 'bool') return <Toggle checked={value === true} onChange={onCommit} label={value === true ? 'true' : 'false'} testId={testId} />
  if (type === 'int' || type === 'float') {
    const ok = (s: string) => s.trim() !== '' && Number.isFinite(Number(s)) && (type === 'float' || Number.isInteger(Number(s)))
    return <input className={`${styles.input} ${styles.number}`} aria-label={label} value={draft} inputMode="decimal" data-testid={testId} data-error={draft && !ok(draft) ? '' : undefined}
      onChange={e => { setDraft(e.target.value); if (ok(e.target.value)) onCommit(Number(e.target.value)) }} onKeyDown={e => e.stopPropagation()} />
  }
  const en = enums.get(type)?.decl
  if (en) return <Choice value={typeof value === 'string' ? value : undefined} options={en.members.map(m => ({ value: m, label: `${type}.${m}` }))} defaultLabel={value === undefined ? '—' : undefined} onChange={v => v && onCommit(v)} label={label} testId={testId} />
  if (type.startsWith('ref:')) {
    const t = type.slice(4)
    const ids = [...entities.entries].filter(([, e]) => e.decl.type === t).map(([id]) => id).sort()
    return <Choice value={typeof value === 'string' ? value : undefined} options={ids} defaultLabel={value === undefined ? '— none —' : undefined} onChange={v => v && onCommit(v)} label={label} testId={testId} />
  }
  return <input className={styles.input} aria-label={label} value={draft} data-testid={testId} onChange={e => { setDraft(e.target.value); onCommit(e.target.value) }} onKeyDown={e => e.stopPropagation()} />
}
