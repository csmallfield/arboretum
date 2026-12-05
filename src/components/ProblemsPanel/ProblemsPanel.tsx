import { useValidationStore } from '@/store/validationStore'
import { useGraphStore } from '@/store/graphStore'
import { useProjectStore, entryConvKey } from '@/store/projectStore'
import { useSelectionStore } from '@/store/selectionStore'
import { key } from '@/types/model'
import type { Problem } from '@/lib/validate'
import styles from './ProblemsPanel.module.css'

/*
 * ProblemsPanel — the bottom dock surfacing live refcheck output (design §13).
 * Clicking a problem navigates to its target: opens the owning conversation,
 * selects the node/link, and points the Inspector at it. Variables and
 * conversations have no canvas node, so they only steer the Inspector/graph
 * where that's meaningful.
 */

export function ProblemsPanel() {
  const open = useGraphStore(s => s.problemsOpen)
  const setProblemsOpen = useGraphStore(s => s.setProblemsOpen)
  const problems = useValidationStore(s => s.problems)

  if (!open) return null

  const errors = problems.filter(p => p.severity === 'error')
  const warnings = problems.filter(p => p.severity === 'warning')

  return (
    <section className={styles.panel}>
      <header className={styles.head}>
        <span className={styles.title}>Problems</span>
        <span className={styles.counts}>
          <span className={styles.errCount}>{errors.length} errors</span>
          <span className={styles.warnCount}>{warnings.length} warnings</span>
        </span>
        <button className={styles.closeBtn} onClick={() => setProblemsOpen(false)} aria-label="Close problems">×</button>
      </header>
      <div className={styles.list}>
        {problems.length === 0 && <div className={styles.clean}>No problems — model validates clean.</div>}
        {problems.map((p, i) => (
          <button key={i} className={styles.item} onClick={() => navigateTo(p)}>
            <span className={`${styles.icon} ${p.severity === 'error' ? styles.iconErr : styles.iconWarn}`}>
              {p.severity === 'error' ? '✕' : '!'}
            </span>
            <span className={styles.msg}>{p.message}</span>
            <span className={styles.target}>{targetLabel(p)}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

function targetLabel(p: Problem): string {
  switch (p.target.kind) {
    case 'entry': return p.target.key
    case 'asset': return p.target.key
    case 'link': return `link ${p.target.id}`
    case 'variable': return p.target.name
    case 'conversation': return p.target.key
    case 'project': return 'project'
  }
}

function navigateTo(p: Problem) {
  const graph = useGraphStore.getState()
  const sel = useSelectionStore.getState()
  const model = useProjectStore.getState().model
  if (!model) return

  switch (p.target.kind) {
    case 'entry': {
      graph.setActiveConversation(entryConvKey(p.target.key))
      sel.select(p.target.key)
      graph.setInspectorTarget({ kind: 'entry', key: p.target.key })
      break
    }
    case 'asset': {
      sel.select(p.target.key)
      graph.setInspectorTarget({ kind: 'asset', key: p.target.key })
      break
    }
    case 'link': {
      const id = p.target.id
      const l = model.links.find(x => x.id === id)
      if (l) graph.setActiveConversation(key(l.origin_module, l.origin_conversation_id))
      sel.select(`edge:${id}`)
      graph.setInspectorTarget({ kind: 'link', id })
      break
    }
    case 'conversation': {
      graph.setActiveConversation(p.target.key)
      break
    }
    case 'project':
      break
    case 'variable':
      graph.setInspectorTarget({ kind: 'variable', name: p.target.name })
      break
  }
}
