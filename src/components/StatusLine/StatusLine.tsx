/*
 * components/StatusLine/StatusLine.tsx — the bar under the canvas: what is
 * selected (its file and uid; click the uid to copy it), the project's
 * problem counts ("checking…" and dimmed while deferred re-checks run), and
 * the last operation with Undo (and Redo).
 */

import { useDiagnosticIndex, useDoc } from '@/hooks/useProject'
import { useProjectStore } from '@/store/projectStore'
import { toast } from '@/store/toastStore'
import { useViewStore } from '@/store/viewStore'
import styles from './StatusLine.module.css'

export function StatusLine() {
  const doc = useDoc()
  const diag = useDiagnosticIndex()
  const selected = useViewStore(s => s.selected)
  const address = useViewStore(s => s.address)
  const wire = useViewStore(s => s.wire)
  const checking = useProjectStore(s => s.checking)
  if (!doc) return null
  const conv = address ? doc.project.index.conversationByAddress.get(address) : undefined
  const ids = [...selected]
  const one = ids.length === 1 ? ids[0] : null
  const file = one?.startsWith('s_') || one?.startsWith('b_') ? conv?.layoutPath ?? conv?.path : conv?.path
  const counts = { error: 0, warning: 0 }
  for (const d of diag?.diagnostics ?? []) if (d.severity !== 'info') counts[d.severity]++
  const copy = (uid: string) => { void navigator.clipboard?.writeText(uid); toast.info(`Copied ${uid}`) }
  return (
    <footer className={styles.bar} data-testid="status-line">
      <span className={styles.where}>
        {file && <span className={styles.file}>{file}</span>}
        {one && <button className={styles.uid} onClick={() => copy(one)} title="Copy the uid">{one} ⧉</button>}
        {wire && <span className={styles.muted}>wire {wire.replace('>', ' → port ')}</span>}
        {ids.length > 1 && <span className={styles.muted}>{ids.length} selected</span>}
        {!file && !wire && ids.length === 0 && conv && <span className={styles.file}>{conv.path}</span>}
      </span>
      <span className={styles.counts} data-stale={checking || undefined} title={checking ? 'Re-checking the conversations a declaration edit affects; counts update when done' : undefined}>
        {checking && <span className={styles.checking} data-testid="checking" role="status">checking…</span>}
        <span data-severity="error">{counts.error} error{counts.error === 1 ? '' : 's'}</span>
        <span data-severity="warning">{counts.warning} warning{counts.warning === 1 ? '' : 's'}</span>
      </span>
      <span className={styles.history}>
        {doc.undoLabel && <span className={styles.muted}>last: {doc.undoLabel}</span>}
        <button className={styles.btn} disabled={!doc.canUndo} onClick={() => useProjectStore.getState().undo()} title="Undo (Ctrl+Z)" data-testid="status-undo">Undo</button>
        <button className={styles.btn} disabled={!doc.canRedo} onClick={() => useProjectStore.getState().redo()} title={`Redo${doc.redoLabel ? `: ${doc.redoLabel}` : ''} (Ctrl+Shift+Z)`}>Redo</button>
      </span>
    </footer>
  )
}
