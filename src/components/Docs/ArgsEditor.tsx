/*
 * components/Docs/ArgsEditor.tsx — an ordered argument list (a function's
 * or command's args, a rule's params): name, type, doc per row; add,
 * remove, reorder. Edited as a draft and applied as ONE refactoring: the
 * library rewrites call sites and cmd actions (reordered, dropped, a
 * placeholder for a new argument, reported). Also DocExprField: an
 * expression in a schema or rule scope.
 */

import { useState } from 'react'
import type { ArgDecl, Diagnostic, Expected, Scope } from '@/bdf4'
import { CodeField } from '@/components/Fields/CodeField'
import { useDoc } from '@/hooks/useProject'
import { styles, TypeSelect } from './common'

interface DraftArg extends ArgDecl { from: number | null }

export function ArgsEditor({ args, onApply, what, testId = 'args' }: { args: readonly ArgDecl[]; onApply: (args: ArgDecl[], mapping: (number | null)[]) => boolean; what: string; testId?: string }) {
  const initial = () => args.map((a, i) => ({ ...a, from: i }))
  const [draft, setDraft] = useState<DraftArg[]>(initial)
  const [base, setBase] = useState(JSON.stringify(args))
  if (JSON.stringify(args) !== base) { setBase(JSON.stringify(args)); setDraft(initial()) }
  const changed = JSON.stringify(draft.map(({ from: _f, ...a }) => a)) !== base || draft.some((a, i) => a.from !== i)
  const set = (i: number, patch: Partial<DraftArg>) => setDraft(d => d.map((a, j) => (j === i ? { ...a, ...patch } : a)))
  const move = (i: number, delta: number) => setDraft(d => { const n = [...d]; const j = i + delta; if (j < 0 || j >= n.length) return d; [n[i], n[j]] = [n[j], n[i]]; return n })
  const names = draft.map(a => a.name)
  const bad = draft.find(a => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(a.name)) ?? draft.find((a, i) => names.indexOf(a.name) !== i)
  return (
    <div className={styles.card} data-testid={testId}>
      {draft.length === 0 && <span className={styles.hint}>No {what}s.</span>}
      {draft.map((a, i) => (
        <div key={i} className={styles.listRow} data-testid={`${testId}-${i}`}>
          <input className={styles.select} value={a.name} onChange={e => set(i, { name: e.target.value })} aria-label={`${what} ${i + 1} name`} data-testid={`${testId}-${i}-name`} onKeyDown={e => e.stopPropagation()} style={{ fontFamily: 'var(--font-mono)' }} />
          <TypeSelect value={a.type} onChange={t => set(i, { type: t })} testId={`${testId}-${i}-type`} label={`${what} ${i + 1} type`} commit="now" />
          <input className={styles.select} value={a.doc ?? ''} placeholder="doc" onChange={e => set(i, { doc: e.target.value || undefined })} aria-label={`${what} ${i + 1} doc`} onKeyDown={e => e.stopPropagation()} />
          <button className={styles.mini} disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${a.name} up`}>↑</button>
          <button className={styles.mini} disabled={i === draft.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${a.name} down`}>↓</button>
          <button className={styles.mini} onClick={() => setDraft(d => d.filter((_, j) => j !== i))} aria-label={`Remove ${a.name}`}>×</button>
          {a.from === null && <span className={styles.hint}>new</span>}
        </div>
      ))}
      <div className={styles.buttons}>
        <button className={styles.btn} onClick={() => setDraft(d => [...d, { name: `${what}${d.length + 1}`, type: 'int', from: null }])} data-testid={`${testId}-add`}>+ {what}</button>
        {changed && <>
          <button className={styles.primary} disabled={!!bad} onClick={() => { if (onApply(draft.map(({ from: _f, ...a }) => a), draft.map(a => a.from))) setBase('') }} data-testid={`${testId}-apply`}>Apply (rewrites the uses)</button>
          <button className={styles.btn} onClick={() => setDraft(initial())}>Reset</button>
          {bad && <span className={styles.error}>“{bad.name}”: names must be distinct identifiers</span>}
        </>}
      </div>
    </div>
  )
}

/** An expression in a declaration (a function mock, a check model's condition, a rule): checked in its scope, committed when typing pauses. */
export function DocExprField({ value, scope, expected, onCommit, testId, placeholder, diagnostics, optional }: {
  value: string; scope: Scope; expected: Expected; onCommit: (src: string) => void; testId?: string; placeholder?: string; diagnostics?: readonly Diagnostic[]; optional?: boolean
}) {
  const doc = useDoc()
  return (
    <CodeField kind="expr" value={value} scope={scope} expected={expected} onCommit={onCommit} project={doc?.project} placeholder={placeholder} optional={optional}
      external={(diagnostics ?? []).map(d => ({ code: d.code, message: d.message }))} testId={testId} onBlur={() => doc?.breakCoalescing()} />
  )
}
