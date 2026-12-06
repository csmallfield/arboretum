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
 * lib/pendingEdits, through hooks/useDraft) and coalesced into one undo step
 * per field (the caller passes a coalescing key); leaving the field ends the
 * burst. Numbers, selects and toggles commit when a burst pauses too
 * (CommitMode 'pause'); 'now' is for local form state.
 */

import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { expectedAt, fieldScope, previewText, type Diagnostic, type EntityView, type Expected, type JsonScalar } from '@/bdf4'
import { useDiagnosticIndex, useDoc } from '@/hooks/useProject'
import { usePlayStore } from '@/store/playStore'
import { useProjectStore } from '@/store/projectStore'
import { PICK_PAUSE_MS, TYPING_PAUSE_MS, useDraft } from '@/hooks/useDraft'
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
  const { draft, change, flush } = useDraft(value ?? '', onCommit)
  const problem = validate?.(draft) ?? null
  return (
    <span className={styles.inputWrap}>
      <input
        className={`${styles.input} ${mono ? styles.mono : ''}`} value={draft} placeholder={placeholder} aria-label={label} autoFocus={autoFocus}
        data-testid={testId} aria-invalid={!!problem} data-error={problem ? '' : undefined}
        onChange={e => change(e.target.value, !validate?.(e.target.value))}
        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') { flush(); onEnter?.() } if (e.key === 'Escape') e.currentTarget.blur() }}
        onBlur={() => { flush(); endBurst() }}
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

/** A number, committed when typing pauses (empty commits undefined; text that is not a number is shown, not committed). */
export function NumberInput({ value, onCommit, placeholder, int = true, label, testId }: { value: number | undefined; onCommit: (v: number | undefined) => void; placeholder?: string; int?: boolean; label?: string; testId?: string }) {
  const parse = (v: string): number | undefined => (v === '' ? undefined : Number(v))
  const { draft, change, flush } = useDraft(value === undefined ? '' : String(value), v => onCommit(parse(v)), TYPING_PAUSE_MS, sameNumberText)
  const ok = (v: string) => v === '' || (int ? /^-?\d+$/.test(v) : Number.isFinite(Number(v)))
  return (
    <input className={`${styles.input} ${styles.number}`} value={draft} placeholder={placeholder} inputMode="decimal" aria-label={label} data-testid={testId} data-error={ok(draft) ? undefined : ''}
      onChange={e => change(e.target.value, ok(e.target.value))}
      onBlur={() => { flush(); endBurst() }}
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') flush() }} />
  )
}

/** Two number texts are the same value ("1.0" and "1": the echo of a commit does not replace what was typed). */
const sameNumberText = (a: string, b: string) => a === b || (a !== '' && b !== '' && Number(a) === Number(b))

/**
 * How a select or toggle commits: 'pause' (the default) shows the pick at once and commits when picking
 * pauses — arrowing through a select's options is one commit, not one per option; 'now' commits each
 * pick (local form state, e.g. inside a dialog or a draft with its own Apply).
 */
export type CommitMode = 'pause' | 'now'

/** One of a few values; `undefined` value means the member's default (shown first). */
export function Choice<T extends string>({ value, options, onChange, defaultLabel, label, testId, commit = 'pause' }: {
  value: T | undefined; options: readonly (T | { value: T; label: string })[]; onChange: (v: T | undefined) => void; defaultLabel?: string; label?: string; testId?: string
  commit?: CommitMode
}) {
  const d = useDraft<T | undefined>(value, onChange, PICK_PAUSE_MS)
  const pick = (v: T | undefined) => { if (commit === 'now') onChange(v); else d.change(v) }
  return (
    <select className={styles.select} value={(commit === 'now' ? value : d.draft) ?? ''} aria-label={label} data-testid={testId}
      onChange={e => pick((e.target.value || undefined) as T | undefined)} onBlur={d.flush} onKeyDown={e => e.stopPropagation()}>
      {defaultLabel !== undefined && <option value="">{defaultLabel}</option>}
      {options.map(o => (typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
    </select>
  )
}

export function Toggle({ checked, onChange, label, testId, commit = 'pause' }: { checked: boolean; onChange: (v: boolean) => void; label: string; testId?: string; commit?: CommitMode }) {
  const d = useDraft(checked, onChange, PICK_PAUSE_MS)
  const on = commit === 'now' ? checked : d.draft
  return (
    <label className={styles.toggle}>
      <input type="checkbox" checked={on} onChange={e => { if (commit === 'now') onChange(e.target.checked); else d.change(e.target.checked) }} onBlur={d.flush} data-testid={testId} onKeyDown={e => e.stopPropagation()} />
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

/** A member of a conversation file whose diagnostics a control shows inside itself (its current value's problem). */
export interface FieldAt { address: string; path: string }

/** The worst diagnostic at a conversation member (for showing inside the control that edits it). */
function useFieldDiagnostic(at: FieldAt | undefined): Diagnostic | undefined {
  const doc = useDoc()
  const file = at ? doc?.project.index.conversationByAddress.get(at.address)?.path : undefined
  const list = useDiagnosticsAt(file, at?.path ?? '')
  return list.find(d => d.severity === 'error') ?? list.find(d => d.severity === 'warning')
}

/**
 * A searchable dropdown: a button that opens a filtered list (type, ↑/↓, Enter). Used for targets, speakers, variables, commands, nodes.
 * `problems(keys)` says, for the choices in view, which would produce a diagnostic if picked and why (asked only while open, for at
 * most the 200 shown — the library's nodeChoiceProblems behind it): those are dimmed, with the reason on hover. `at` names the member
 * the picker edits: the current value's diagnostic is shown inside the button.
 */
export function Picker({ items, onPick, value, placeholder = 'Choose…', compact, testId, open: openProp, onClose, label, problems, at: field }: {
  items: PickItem[]; onPick: (i: PickItem) => void; value?: string; placeholder?: string; compact?: boolean; testId?: string
  /** open it right away (a Call just created opens its target picker) */
  open?: boolean; onClose?: () => void; label?: string
  problems?: (keys: readonly string[]) => ReadonlyMap<string, string>
  at?: FieldAt
}) {
  const [open, setOpen] = useState(!!openProp)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const btn = useRef<HTMLButtonElement>(null)
  const [pos, setPos] = useState<{ x: number; y: number; w: number; up: boolean } | null>(null)
  const current = useFieldDiagnostic(field)
  useEffect(() => { if (openProp) setOpen(true) }, [openProp])
  useEffect(() => {
    if (!open || !btn.current) return
    const r = btn.current.getBoundingClientRect()
    const up = r.bottom + 300 > window.innerHeight
    setPos({ x: Math.min(r.left, window.innerWidth - 340), y: up ? r.top : r.bottom + 2, w: Math.max(r.width, 300), up })
  }, [open])
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (s ? items.filter(i => i.label.toLowerCase().includes(s) || i.key.toLowerCase().includes(s) || i.detail?.toLowerCase().includes(s)) : items).slice(0, 200)
  }, [items, q])
  const problemsRef = useRef(problems)
  problemsRef.current = problems
  const reasons = useMemo(() => (open && problemsRef.current ? problemsRef.current(filtered.map(i => i.key)) : null), [open, filtered])
  const close = () => { setOpen(false); setQ(''); onClose?.() }
  const pick = (i: PickItem) => { onPick(i); close() }
  const shown = items.find(i => i.key === value)
  return (
    <>
      <button ref={btn} className={`${styles.pickerButton} ${compact ? styles.compact : ''}`} onClick={() => setOpen(o => !o)} data-testid={testId} aria-haspopup="listbox" aria-label={label}
        data-severity={current?.severity} title={current ? `${current.code}: ${current.message}` : undefined} aria-invalid={current?.severity === 'error' || undefined}>
        <span className={value ? styles.pickerValue : styles.pickerPlaceholder}>{shown?.label ?? value ?? placeholder}</span>
        {current && <span className={styles.pickerProblem} data-testid={testId ? `${testId}-problem` : undefined}>⚠ {current.message}</span>}
        {!compact && <span className={styles.caret}>▾</span>}
      </button>
      {open && pos && createPortal(
        <div className={styles.pop} style={pos.up ? { left: pos.x, bottom: window.innerHeight - pos.y, width: pos.w } : { left: pos.x, top: pos.y, width: pos.w }} onPointerDown={e => e.stopPropagation()}>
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
            {filtered.map((i, n) => {
              const why = reasons?.get(i.key)
              return (
                <li key={i.key} role="option" aria-selected={n === active} className={n === active ? styles.popActive : undefined} data-invalid={why ? '' : undefined} title={why}
                  data-key={i.key} ref={el => { if (n === active) el?.scrollIntoView({ block: 'nearest' }) }}
                  onPointerDown={e => { e.preventDefault(); pick(i) }} onPointerEnter={() => setActive(n)}>
                  <span className={styles.popLabel}>{why && <span className={styles.popWarn} aria-label={`would be a problem: ${why}`}>⚠ </span>}{i.label}</span>
                  {i.detail && <span className={styles.popDetail}>{i.detail}</span>}
                </li>
              )
            })}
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
  if (type === 'bool') return <Toggle checked={value === true} onChange={onCommit} label={value === true ? 'true' : 'false'} testId={testId} />
  if (type === 'int' || type === 'float') return <NumberInput value={typeof value === 'number' ? value : undefined} int={type === 'int'} onCommit={v => { if (v !== undefined) onCommit(v) }} label={label} testId={testId} />
  const en = enums.get(type)?.decl
  if (en) return <Choice value={typeof value === 'string' ? value : undefined} options={en.members.map(m => ({ value: m, label: `${type}.${m}` }))} defaultLabel={value === undefined ? '—' : undefined} onChange={v => v && onCommit(v)} label={label} testId={testId} />
  if (type.startsWith('ref:')) {
    const t = type.slice(4)
    const ids = [...entities.entries].filter(([, e]) => e.decl.type === t).map(([id]) => id).sort()
    return <Choice value={typeof value === 'string' ? value : undefined} options={ids} defaultLabel={value === undefined ? '— none —' : undefined} onChange={v => v && onCommit(v)} label={label} testId={testId} />
  }
  return <TextInput value={typeof value === 'string' ? value : value === undefined ? '' : String(value)} onCommit={onCommit} label={label} testId={testId} />
}
