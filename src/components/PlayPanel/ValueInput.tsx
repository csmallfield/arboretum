/*
 * components/PlayPanel/ValueInput.tsx — a typed control for a BDF value
 * (§6.1): a checkbox for bool, a number field for int and float, a select
 * of members for an enum, a select of entities of the type for a ref
 * (registered ones included), a text field for string. Commits JSON scalars
 * (enums as member names, refs as entity ids) on change / blur.
 */

import { useEffect, useState } from 'react'
import type { JsonScalar } from '@/bdf4'
import type { PlayController } from '@/editor/play/PlayController'
import styles from './PlayPanel.module.css'

interface Props {
  type: string
  value: JsonScalar | null
  controller: PlayController
  onCommit: (v: JsonScalar) => void
  label?: string
}

export function ValueInput({ type, value, controller, onCommit, label }: Props) {
  const schema = controller.program.schema
  const [draft, setDraft] = useState(value === null ? '' : String(value))
  useEffect(() => { setDraft(value === null ? '' : String(value)) }, [value])
  if (type === 'bool') return <input type="checkbox" aria-label={label} checked={value === true} onChange={e => onCommit(e.target.checked)} />
  if (type === 'int' || type === 'float') {
    const commit = () => {
      const n = Number(draft)
      if (draft.trim() !== '' && Number.isFinite(n) && (type === 'float' || Number.isInteger(n)) && n !== value) onCommit(n)
      else setDraft(value === null ? '' : String(value))
    }
    return <input className={styles.num} aria-label={label} value={draft} inputMode="decimal" onChange={e => setDraft(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') commit() }} />
  }
  const en = schema.enums.get(type)?.decl
  if (en) {
    return (
      <select className={styles.sel} aria-label={label} value={value === null ? '' : String(value)} onChange={e => onCommit(e.target.value)}>
        {value === null && <option value="">—</option>}
        {en.members.map(m => <option key={m} value={m}>{type}.{m}</option>)}
      </select>
    )
  }
  if (type.startsWith('ref:')) {
    const t = type.slice(4)
    const ids = [...controller.rt.entities.entries].filter(([, e]) => e.decl.type === t).map(([id]) => id).sort()
    return (
      <select className={styles.sel} aria-label={label} value={value === null ? '' : String(value)} onChange={e => onCommit(e.target.value)}>
        {value === null && <option value="">— none —</option>}
        {ids.map(id => <option key={id} value={id}>{id}</option>)}
      </select>
    )
  }
  return <input className={styles.str} aria-label={label} value={draft} onChange={e => setDraft(e.target.value)} onBlur={() => { if (draft !== value) onCommit(draft) }} onKeyDown={e => { if (e.key === 'Enter' && draft !== value) onCommit(draft) }} />
}
