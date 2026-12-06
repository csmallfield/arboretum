/*
 * components/Fields/CodeField.tsx — the one field for expressions and line
 * texts: a plain <textarea> over a syntax-coloured mirror, live checking
 * and autocomplete.
 *
 * Why an overlay and not an editor framework: what the field needs —
 * colouring, error underlines, a completion list at the caret, Enter/Tab/
 * Escape handling — is a transparent textarea (which keeps native editing,
 * IME, undo inside the field, selection and accessibility) over a <pre>
 * that renders the same characters coloured. The two share font, padding and
 * wrapping (CodeField.module.css), so they line up character for character;
 * the caret position for the popover is measured on a marker in the mirror.
 *
 * Everything about the format comes from the library: the check (bdf4
 * fields.ts — names, types, the type the site expects, spans), the
 * completions (complete.ts — from the same scope) and the preview
 * (preview.ts). This component only renders and edits.
 *
 * Committing:
 *   live       (inspector) a change that parses is committed when typing
 *              pauses (COMMIT_PAUSE_MS), on blur, and before undo, save or
 *              playtest (lib/pendingEdits) — a commit re-validates and
 *              re-renders the canvas, too much to do on every keystroke in a
 *              big conversation; the store coalesces the burst into one undo
 *              step; a change that does not parse stays in the field, shown
 *              as an error, until it does
 *   explicit   (in place on the canvas) Enter commits, Escape cancels, Tab
 *              commits and asks for the next row
 *
 * A text field has a small insert menu ({…}) that writes the skeleton of a
 * value, plural or select placeholder at the caret — ICU's syntax, so
 * nobody has to remember it — and selects the part to fill in first.
 */

/** Placeholder skeletons for the text insert menu: the text, and the range to select after inserting. */
const SKELETONS: { key: string; label: string; text: string; select: [number, number] }[] = [
  { key: 'value', label: 'Value  {name}', text: '{name}', select: [1, 5] },
  { key: 'plural', label: 'Plural  {n, plural, …}', text: '{n, plural, one {# thing} other {# things}}', select: [1, 2] },
  { key: 'select', label: 'Select  {x, select, …}', text: '{x, select, other {…}}', select: [1, 2] },
]

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  checkExprField, checkTextField, completeExpr, completeText, describeExpected,
  type Completion, type CompletionResult, type Expected, type FieldCheck, type Project, type Scope,
} from '@/bdf4'
import { exprTokens, textTokens, type Token } from '@/lib/exprTokens'
import { setDraft as publishDraft } from '@/lib/drafts'
import { registerPendingEdit } from '@/lib/pendingEdits'
import styles from './CodeField.module.css'

export interface CodeFieldProps {
  kind: 'expr' | 'text'
  value: string
  scope: Scope | null
  expected?: Expected
  /** called with a source that parses (live) or on Enter/Tab/blur (explicit) */
  onCommit: (src: string) => void
  /** explicit mode: Escape */
  onCancel?: () => void
  /** explicit mode: Tab (after committing) — move to the next row */
  onTab?: (shift: boolean) => void
  /** live (inspector, the default) or explicit (in place on the canvas) */
  mode?: 'live' | 'explicit'
  /** the project for seen()/count() uid search */
  project?: Project | null
  /** the conversation being edited (its lines rank first in uid search) */
  home?: string
  placeholder?: string
  autoFocus?: boolean
  /** an empty value is allowed (an optional member: empty removes it) */
  optional?: boolean
  /** extra problems for this field from the project (diagnostics at its path) */
  external?: { message: string; code: string }[]
  label?: string
  /** a short preview line under the field (texts) */
  preview?: string
  testId?: string
  /** select the whole value on focus */
  selectOnFocus?: boolean
  /** publish the draft under this key while typing (lib/drafts: the canvas shows it before the commit) */
  draftKey?: string
  /** after leaving the field (and committing) */
  onBlur?: () => void
}

/** How long typing must pause before a live field commits its draft. */
const COMMIT_PAUSE_MS = 250

interface Segment { t: string; k: Token['k']; err: boolean }

/** Tokens split at error span edges, so errors can be underlined in the mirror. */
function segments(src: string, kind: 'expr' | 'text', spans: { start: number; end: number }[]): Segment[] {
  const tokens = kind === 'expr' ? exprTokens(src) : textTokens(src)
  const out: Segment[] = []
  let pos = 0
  const inErr = (i: number) => spans.some(s => i >= s.start && i < Math.max(s.end, s.start + 1))
  for (const tok of tokens) {
    let run = '', runErr = inErr(pos)
    for (const ch of tok.t) {
      const e = inErr(pos)
      if (e !== runErr && run) { out.push({ t: run, k: tok.k, err: runErr }); run = '' }
      runErr = e
      run += ch
      pos++
    }
    if (run) out.push({ t: run, k: tok.k, err: runErr })
  }
  return out
}

export const CodeField = memo(function CodeField(p: CodeFieldProps) {
  const { kind, value, scope, expected = { k: 'any' }, onCommit, mode = 'live', optional } = p
  const [draft, setDraft] = useState(value)
  const [focused, setFocused] = useState(false)
  const [completion, setCompletion] = useState<CompletionResult | null>(null)
  const [active, setActive] = useState(0)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const mirrorRef = useRef<HTMLPreElement>(null)
  const caretRef = useRef<HTMLSpanElement>(null)
  const [caret, setCaret] = useState(0)
  const [popAt, setPopAt] = useState<{ x: number; y: number; up: boolean } | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const committed = useRef(value)
  const insert = (sk: typeof SKELETONS[number]) => {
    const ta = taRef.current
    const at = ta ? ta.selectionStart : draft.length
    const end = ta ? ta.selectionEnd : draft.length
    const src = draft.slice(0, at) + sk.text + draft.slice(end)
    setMenuOpen(false)
    change(src, at + sk.select[1])
    requestAnimationFrame(() => { const t = taRef.current; if (t) { t.focus(); t.setSelectionRange(at + sk.select[0], at + sk.select[1]) } })
  }

  // a parseable draft waiting for typing to pause (live mode)
  const pending = useRef<{ src: string; timer: ReturnType<typeof setTimeout>; unregister: () => void } | null>(null)
  const onBlurRef = useRef(p.onBlur)
  onBlurRef.current = p.onBlur
  const onCommitRef = useRef(onCommit)
  onCommitRef.current = onCommit
  const draftKeyRef = useRef(p.draftKey)
  draftKeyRef.current = p.draftKey
  const flush = useCallback(() => {
    const q = pending.current
    if (draftKeyRef.current) publishDraft(draftKeyRef.current, undefined)
    if (!q) return
    pending.current = null
    clearTimeout(q.timer)
    q.unregister()
    committed.current = q.src
    onCommitRef.current(q.src)
  }, [])
  const cancelPending = () => { const q = pending.current; if (q) { pending.current = null; clearTimeout(q.timer); q.unregister() } }
  useEffect(() => flush, [flush])                      // unmounting (selection moved on) commits what was typed

  // a change from outside (undo, another view) replaces the draft unless the author is mid-edit with an unparsed draft
  useEffect(() => {
    if (value !== committed.current) { cancelPending(); committed.current = value; setDraft(value) }
  }, [value])

  const check: FieldCheck = useMemo(() => {
    if (!scope) return { diagnostics: [], parses: true }
    if (draft.trim() === '') return { diagnostics: optional || kind === 'text' ? [] : [{ code: 'expr.syntax', message: 'an expression is needed here' }], parses: optional === true || kind === 'text' }
    return kind === 'expr' ? checkExprField(draft, scope, expected) : checkTextField(draft, scope)
  }, [draft, scope, expected, kind, optional])

  const commit = useCallback((src: string) => {
    cancelPending()
    committed.current = src
    onCommit(src)
    if (draftKeyRef.current) publishDraft(draftKeyRef.current, undefined)
  }, [onCommit])

  const schedule = (src: string) => {
    const q = pending.current
    if (q) { clearTimeout(q.timer); q.src = src; q.timer = setTimeout(flush, COMMIT_PAUSE_MS); return }
    pending.current = { src, timer: setTimeout(flush, COMMIT_PAUSE_MS), unregister: registerPendingEdit(flush) }
  }

  const change = (src: string, cursor: number) => {
    setDraft(src)
    if (p.draftKey) publishDraft(p.draftKey, src)
    setCaret(cursor)
    if (mode === 'live') {
      const ok = !scope || src.trim() === '' ? (optional || kind === 'text' || src.trim() !== '') : (kind === 'expr' ? checkExprField(src, scope, expected) : checkTextField(src, scope)).parses
      if (ok) schedule(src)
      else cancelPending()
    }
    refreshCompletion(src, cursor, false)
  }

  const refreshCompletion = (src: string, cursor: number, force: boolean) => {
    if (!scope) return
    const prev = src[cursor - 1] ?? ''
    if (!force && !/[A-Za-z0-9_.(]/.test(prev)) { setCompletion(null); return }
    const r = kind === 'expr' ? completeExpr(src, cursor, scope, p.project ?? undefined, p.home) : completeText(src, cursor, scope, p.project ?? undefined, p.home)
    // nothing to show, or the only match is exactly what is typed
    if (!r.items.length || (r.items.length === 1 && src.slice(r.from, r.to) === r.items[0].insert)) { setCompletion(null); return }
    setCompletion({ ...r, items: r.items.slice(0, 80) })
    setActive(0)
  }

  const accept = (c: Completion) => {
    if (!completion) return
    const src = draft.slice(0, completion.from) + c.insert + draft.slice(completion.to)
    const cursor = completion.from + (c.caret ?? c.insert.length)
    setCompletion(null)
    change(src, cursor)
    requestAnimationFrame(() => { const ta = taRef.current; if (ta) { ta.focus(); ta.setSelectionRange(cursor, cursor) } })
    // an enum name or an entity head goes on to its members
    if (c.insert.endsWith('.')) requestAnimationFrame(() => refreshCompletion(src, cursor, true))
  }

  // grow with the content
  useLayoutEffect(() => {
    const ta = taRef.current
    if (!ta) return
    ta.style.height = '0px'
    ta.style.height = `${ta.scrollHeight}px`
  }, [draft])

  // where the completion list goes: below the caret, flipped up near the bottom, clamped to the window
  useLayoutEffect(() => {
    if (!completion || !caretRef.current) { setPopAt(null); return }
    const r = caretRef.current.getBoundingClientRect()
    const up = r.bottom + 260 > window.innerHeight
    setPopAt({ x: Math.max(4, Math.min(r.left, window.innerWidth - 430)), y: up ? r.top - 4 : r.bottom + 4, up })
  }, [completion, caret, draft])

  useEffect(() => { if (p.autoFocus) requestAnimationFrame(() => { const ta = taRef.current; if (!ta) return; ta.focus(); if (p.selectOnFocus) ta.select(); else ta.setSelectionRange(ta.value.length, ta.value.length) }) }, [p.autoFocus, p.selectOnFocus])

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation()
    if (completion?.items.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(i + 1, completion.items.length - 1)); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(i - 1, 0)); return }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); accept(completion.items[active]); return }
      if (e.key === 'Escape') { e.preventDefault(); setCompletion(null); return }
    }
    if (e.key === ' ' && e.ctrlKey) { e.preventDefault(); refreshCompletion(draft, e.currentTarget.selectionStart, true); return }
    if (mode === 'explicit') {
      if (e.key === 'Escape') { e.preventDefault(); setDraft(committed.current); p.onCancel?.(); return }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (check.parses) commit(draft); return }
      if (e.key === 'Tab') { e.preventDefault(); if (check.parses) { commit(draft); p.onTab?.(e.shiftKey) } return }
    } else {
      if (e.key === 'Enter' && kind === 'expr') { e.preventDefault(); return }      // expressions are one line
      if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.blur() }
    }
  }

  const errs = check.diagnostics
  const spans = errs.map(d => d.span).filter((s): s is { start: number; end: number } => !!s)
  const segs = segments(draft, kind, spans)
  const before = draft.slice(0, caret)

  return (
    <div className={styles.wrap} data-kind={kind} data-focused={focused || undefined} data-error={errs.length > 0 || (p.external?.length ?? 0) > 0 || undefined} data-testid={p.testId}>
      <div className={styles.box}>
        {kind === 'text' && mode === 'live' && (
          <span className={styles.insertWrap}>
            <button type="button" className={styles.insertBtn} onClick={() => setMenuOpen(o => !o)} title="Insert a placeholder (value, plural, select)" aria-label="Insert a placeholder" aria-expanded={menuOpen} data-testid="insert-placeholder">{'{…}'}</button>
            {menuOpen && (
              <span className={styles.insertMenu} role="menu" onPointerDown={e => e.preventDefault()}>
                {SKELETONS.map(sk => <button type="button" key={sk.key} role="menuitem" onClick={() => insert(sk)} data-testid={`insert-${sk.key}`}>{sk.label}</button>)}
              </span>
            )}
          </span>
        )}
        {focused && <pre className={`${styles.mirror} ${styles.probe} ${kind === 'expr' ? styles.code : styles.prose}`} aria-hidden="true">{before}<span ref={caretRef}>|</span></pre>}
        <pre ref={mirrorRef} className={`${styles.mirror} ${kind === 'expr' ? styles.code : styles.prose}`} aria-hidden="true">
          {segs.map((s, i) => <span key={i} className={`${styles[s.k] ?? ''} ${s.err ? styles.err : ''}`}>{s.t}</span>)}
          {draft.length === 0 && <span className={styles.placeholder}>{p.placeholder ?? (kind === 'expr' ? (optional ? 'always' : 'expression') : 'Write the line…')}</span>}
          {'\n'}
        </pre>
        <textarea
          ref={taRef}
          className={`${styles.input} ${kind === 'expr' ? styles.code : styles.prose}`}
          value={draft}
          spellCheck={kind === 'text'}
          rows={1}
          aria-label={p.label}
          title={kind === 'expr' && expected.k !== 'any' ? `must be ${describeExpected(expected)} (Ctrl+Space: suggestions)` : undefined}
          aria-invalid={errs.length > 0}
          onChange={e => change(e.target.value, e.target.selectionStart)}
          onKeyDown={onKey}
          onSelect={e => setCaret(e.currentTarget.selectionStart)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false)
            setCompletion(null)
            if (mode === 'explicit' && check.parses && draft !== committed.current) commit(draft)
            flush()
            onBlurRef.current?.()
          }}
          onPointerDown={e => e.stopPropagation()}
          onDoubleClick={e => e.stopPropagation()}
        />
      </div>
      {(errs.length > 0 || (p.external?.length ?? 0) > 0) && (
        <ul className={styles.problems}>
          {errs.map((d, i) => <li key={i}><span className={styles.code_}>{d.code}</span> {d.message}{d.span ? <span className={styles.pos}> · col {d.span.start + 1}</span> : null}</li>)}
          {!errs.length && p.external?.map((d, i) => <li key={`x${i}`}><span className={styles.code_}>{d.code}</span> {d.message}</li>)}
        </ul>
      )}
      {p.preview !== undefined && p.preview !== draft && draft.includes('{') && <div className={styles.preview} title="Preview (Playtest values or defaults)">“{p.preview}”</div>}
      {completion && popAt && createPortal(
        <ul
          className={styles.completions}
          style={popAt.up ? { left: popAt.x, bottom: window.innerHeight - popAt.y } : { left: popAt.x, top: popAt.y }}
          role="listbox"
          data-testid="completions"
          onPointerDown={e => e.preventDefault()}
        >
          {completion.items.map((c, i) => (
            <li key={`${c.kind}:${c.insert}:${i}`} role="option" aria-selected={i === active} className={i === active ? styles.activeItem : undefined}
              ref={el => { if (i === active) el?.scrollIntoView({ block: 'nearest' }) }}
              onPointerDown={e => { e.preventDefault(); accept(c) }} onPointerEnter={() => setActive(i)}>
              <span className={styles.kind} data-kind={c.kind}>{c.kind}</span>
              <span className={styles.itemLabel}>{c.label}</span>
              {c.detail && <span className={styles.detail}>{c.detail}</span>}
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </div>
  )
})
