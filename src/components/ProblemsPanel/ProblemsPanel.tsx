/*
 * components/ProblemsPanel/ProblemsPanel.tsx — every diagnostic the library
 * reports for the current (unsaved) project, live: severity, code, message,
 * file and path; grouped by file, filterable by severity and by file. A
 * click goes to the node, scenario or declaration (navigate.ts). A problem
 * with an unambiguous fix (the library's quick fixes) offers it as a button.
 */

import { useMemo, useState } from 'react'
import type { Severity } from '@/bdf4'
import { useDiagnosticIndex, useDoc, useProject } from '@/hooks/useProject'
import { edits, quickFix } from '@/store/editActions'
import { useViewStore } from '@/store/viewStore'
import { useProjectStore } from '@/store/projectStore'
import { navigateTo } from './navigate'
import styles from './ProblemsPanel.module.css'

export function ProblemsPanel() {
  const open = useViewStore(s => s.problemsOpen)
  const setPanel = useViewStore(s => s.setPanel)
  const diag = useDiagnosticIndex()
  const project = useProject()
  const doc = useDoc()
  const [show, setShow] = useState<Record<Severity, boolean>>({ error: true, warning: true, info: false })
  const checking = useProjectStore(s => s.checking)
  const [file, setFile] = useState('')
  const all = useMemo(() => diag?.diagnostics ?? [], [diag?.diagnostics])
  const counts = { error: 0, warning: 0, info: 0 }
  for (const d of all) counts[d.severity]++
  const shown = all.filter(d => show[d.severity] && (!file || d.file.toLowerCase().includes(file.toLowerCase())))
  const groups = new Map<string, typeof shown>()
  for (const d of shown) groups.set(d.file, [...(groups.get(d.file) ?? []), d])
  if (!open || !project) return null
  return (
    <section className={styles.panel} aria-label="Problems" data-no-wheel="">
      <header className={styles.head}>
        <span className={styles.title}>Problems</span>
        {checking && <span className={styles.checking} role="status" title="Re-checking the conversations a declaration edit affects; the list updates when done">checking…</span>}
        {(['error', 'warning', 'info'] as const).map(s => (
          <button key={s} className={styles.toggle} data-stale={checking || undefined} data-severity={s} aria-pressed={show[s]} onClick={() => setShow(v => ({ ...v, [s]: !v[s] }))}>
            {counts[s]} {s === 'info' ? 'info' : `${s}${counts[s] === 1 ? '' : 's'}`}
          </button>
        ))}
        <input className={styles.fileFilter} placeholder="Filter by file…" value={file} onChange={e => setFile(e.target.value)} aria-label="Filter problems by file" spellCheck={false} />
        <button className={styles.closeBtn} onClick={() => setPanel('problemsOpen', false)} aria-label="Close problems">×</button>
      </header>
      <div className={styles.list}>
        {shown.length === 0 && <div className={styles.clean}>{all.length === 0 ? 'No problems — the project validates clean.' : 'No problems match the filters.'}</div>}
        {[...groups].map(([f, list]) => (
          <div key={f} className={styles.group}>
            <div className={styles.groupHead}>{f}<span className={styles.groupCount}>{list.length}</span></div>
            {list.map((d, i) => (
              <div key={i} className={styles.itemRow}>
                <button className={styles.item} onClick={() => navigateTo(d, project)}>
                  <span className={`${styles.icon} ${styles[`icon_${d.severity}`]}`}>{d.severity === 'error' ? '✕' : d.severity === 'warning' ? '!' : 'i'}</span>
                  <span className={styles.code}>{d.code}</span>
                  <span className={styles.msg}>{d.message}</span>
                  {d.path && <span className={styles.target}>{d.path}</span>}
                </button>
                {doc && edits.fixesFor(doc, d).map((f, fi) => <button key={fi} className={styles.fix} onClick={() => quickFix(d, fi)} data-testid="problem-fix">{f.label}</button>)}
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  )
}
