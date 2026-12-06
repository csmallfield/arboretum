/*
 * components/Docs/parts.tsx — the components every centre document shares
 * (common.ts has the helpers and re-exports these): the list-and-detail
 * shell, a row, a section heading, the type picker, field diagnostics and
 * the usages list.
 */

import { useState } from 'react'
import type { Diagnostic, UsageTarget } from '@/bdf4'
import { useDoc } from '@/hooks/useProject'
import { PICK_PAUSE_MS, useDraft } from '@/hooks/useDraft'
import type { CommitMode } from '@/components/Fields/Fields'
import { useViewStore, type DocKind } from '@/store/viewStore'
import { goToPlace, placeLabel, typeOptions, useUsagesState, type ListItem } from './common'
import styles from './Docs.module.css'

export function DocShell({ kind, title, sub, actions, items, selected, onSelect, children, testId }: {
  kind: DocKind; title: string; sub?: string; actions?: React.ReactNode; items: ListItem[]; selected?: string
  onSelect?: (key: string) => void; children: React.ReactNode; testId?: string
}) {
  const [q, setQ] = useState('')
  const shown = items.filter(i => !q || i.label.toLowerCase().includes(q.toLowerCase()) || i.key.toLowerCase().includes(q.toLowerCase()))
  const select = onSelect ?? (k => useViewStore.getState().selectDocItem(kind, k))
  let group: string | undefined
  return (
    <div className={styles.doc} data-testid={testId ?? `doc-${kind}`}>
      <div className={styles.head}>
        <span className={styles.title}>{title}</span>
        {sub && <span className={styles.sub}>{sub}</span>}
        <span className={styles.spacer} />
        <div className={styles.buttons}>{actions}</div>
      </div>
      <div className={styles.body}>
        <div className={styles.list}>
          <input className={styles.filter} placeholder="Filter…" value={q} onChange={e => setQ(e.target.value)} aria-label={`Filter ${title}`} onKeyDown={e => e.stopPropagation()} />
          <div className={styles.items} role="listbox" aria-label={title}
            onKeyDown={e => {
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
              e.preventDefault()
              const i = shown.findIndex(x => x.key === selected) + (e.key === 'ArrowDown' ? 1 : -1)
              const next = shown[Math.max(0, Math.min(shown.length - 1, i))]
              if (next) { select(next.key); requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-doc-item="${CSS.escape(next.key)}"]`)?.focus()) }
            }}>
            {shown.map(i => {
              const head = i.group !== undefined && i.group !== group ? <div className={styles.group}>{i.group}</div> : null
              group = i.group
              return (
                <div key={i.key}>
                  {head}
                  <button className={`${styles.item} ${selected === i.key ? styles.itemActive : ''}`} onClick={() => select(i.key)} role="option" aria-selected={selected === i.key} data-doc-item={i.key}>
                    <span className={styles.itemLabel}>{i.label}</span>
                    {i.meta && <span className={styles.itemMeta}>{i.meta}</span>}
                    {i.severity && <span className={styles.dot} data-severity={i.severity} />}
                  </button>
                </div>
              )
            })}
            {shown.length === 0 && <div className={styles.group}>none</div>}
          </div>
        </div>
        <div className={styles.detail}>{children}</div>
      </div>
    </div>
  )
}

export function Row({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return <div className={styles.row}><span className={styles.label} title={hint}>{label}</span><div>{children}</div></div>
}

export function Sect({ title, count, children }: { title: string; count?: number; children?: React.ReactNode }) {
  return <><h3 className={styles.section}>{title}{count !== undefined && <span className={styles.count}>{count}</span>}</h3>{children}</>
}

/** A declared type (bool, int, …, enums, ref:<EntityType>); commits when picking pauses unless `commit` is 'now' (a local draft). */
export function TypeSelect({ value, onChange, refs = true, testId, label, commit = 'pause' }: { value: string; onChange: (t: string) => void; refs?: boolean; testId?: string; label?: string; commit?: CommitMode }) {
  const doc = useDoc()
  const d = useDraft(value, onChange, PICK_PAUSE_MS)
  if (!doc) return null
  const opts = typeOptions(doc.project, refs)
  const shown = commit === 'now' ? value : d.draft
  return (
    <select className={styles.select} value={shown} onChange={e => { if (commit === 'now') onChange(e.target.value); else d.change(e.target.value) }} onBlur={d.flush}
      data-testid={testId} aria-label={label ?? 'type'} onKeyDown={e => e.stopPropagation()}>
      {!opts.includes(shown) && <option value={shown}>{shown} (unknown)</option>}
      {opts.map(t => <option key={t} value={t}>{t}</option>)}
    </select>
  )
}

export function Diagnostics({ list }: { list: readonly Diagnostic[] }) {
  if (!list.length) return null
  return <>{list.map((d, i) => <div key={i} className={styles.diag} data-severity={d.severity} data-testid="field-diagnostic"><span className={styles.diagCode}>{d.code}</span>{d.message}</div>)}</>
}

export function Usages({ target, title = 'Used by' }: { target: UsageTarget; title?: string }) {
  const { list, pending } = useUsagesState(target)
  return (
    <>
      <Sect title={title} count={list.length} />
      {pending && <span className={styles.hint} data-testid="usages-pending">finding usages…</span>}
      {pending && list.length === 0 ? null : list.length === 0 ? <span className={styles.hint}>Not used anywhere.</span> : (
        <div className={styles.usages} data-testid="usages">
          {list.slice(0, 300).map((p, i) => (
            <button key={i} className={styles.usage} onClick={() => goToPlace(p)} title={`${p.file} ${p.path}`}>
              <span className={styles.usageWhere}>{placeLabel(p)}</span>
              <span className={styles.usagePath}>{p.path}</span>
              {p.src && <span className={styles.usageSrc}>{p.src}</span>}
            </button>
          ))}
          {list.length > 300 && <span className={styles.hint}>… and {list.length - 300} more</span>}
        </div>
      )}
    </>
  )
}
