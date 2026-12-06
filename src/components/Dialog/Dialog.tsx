/*
 * components/Dialog/Dialog.tsx — renders the app's dialog (store/dialogStore):
 * a title, a message, a scrolling list of details, typed fields with live
 * validation, Cancel and a confirm button. Enter confirms (when every field
 * is valid), Escape cancels, a click outside cancels; the first field (or
 * the confirm button) takes focus.
 */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDialogStore } from '@/store/dialogStore'
import styles from './Dialog.module.css'

export function DialogHost() {
  const open = useDialogStore(s => s.open)
  if (!open) return null
  return <DialogBox key={open.title + (open.fields?.map(f => f.key).join() ?? '')} />
}

function DialogBox() {
  const spec = useDialogStore(s => s.open)!
  const close = useDialogStore(s => s.close)
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries((spec.fields ?? []).map(f => {
    const first = f.options?.[0]
    return [f.key, f.value ?? (first === undefined ? '' : typeof first === 'string' ? first : first.value)]
  })))
  const goRef = useRef<HTMLButtonElement>(null)
  const problems = (spec.fields ?? []).map(f => f.validate?.(values[f.key] ?? '', values) ?? null)
  const ok = problems.every(p => p === null)
  const go = () => { if (ok) close(values) }
  useEffect(() => { if (!spec.fields?.length) goRef.current?.focus() }, [spec.fields])
  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') close(null)
    if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); go() }
  }
  return createPortal(
    <div className={styles.overlay} onPointerDown={e => { if (e.target === e.currentTarget) close(null) }}>
      <div className={styles.dialog} role="dialog" aria-modal="true" aria-label={spec.title} data-testid={spec.testId ?? 'app-dialog'} onKeyDown={onKey}>
        <h2 className={styles.title}>{spec.title}</h2>
        {spec.message && <p className={styles.message}>{spec.message}</p>}
        {spec.details && spec.details.length > 0 && (
          <ul className={styles.details} data-testid="dialog-details">{spec.details.map((d, i) => <li key={i}>{d}</li>)}</ul>
        )}
        {(spec.fields ?? []).map((f, i) => (
          <label key={f.key} className={styles.field}>
            <span>{f.label}</span>
            {f.options ? (
              <select value={values[f.key]} onChange={e => setValues(v => ({ ...v, [f.key]: e.target.value }))} autoFocus={i === 0} data-testid={`dialog-${f.key}`}>
                {f.options.map(o => (typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
              </select>
            ) : (
              <input value={values[f.key]} placeholder={f.placeholder} autoFocus={i === 0} spellCheck={false} className={f.mono === false ? '' : styles.mono}
                aria-invalid={!!problems[i]} data-testid={`dialog-${f.key}`} onChange={e => setValues(v => ({ ...v, [f.key]: e.target.value }))} />
            )}
            {problems[i] && (values[f.key] ?? '') !== '' && <span className={styles.problem}>{problems[i]}</span>}
          </label>
        ))}
        <div className={styles.buttons}>
          {spec.cancel !== '' && <button className={styles.cancel} onClick={() => close(null)}>{spec.cancel ?? 'Cancel'}</button>}
          <button ref={goRef} className={spec.danger ? styles.danger : styles.go} disabled={!ok} onClick={go} data-testid="dialog-confirm">{spec.confirm}</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
