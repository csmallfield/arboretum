/*
 * components/Node/Rows.tsx — the fixed-height rows that carry output ports:
 * a Choice's options (and its otherwise), a Select's cases, a Check's info
 * rows and outcomes. Each row is exactly --row-h high, so the ports
 * (positioned from editor/graph/shapes.ts) sit on them; long content is
 * ellipsised here and shown in full in the tooltip and the inspector.
 */

import type { CheckNode, ChoiceNode, SelectNode } from '@/bdf4'
import { Expr } from '@/components/Code/Code'
import { useViewStore } from '@/store/viewStore'
import styles from './Node.module.css'

export function ChoiceRows({ node }: { node: ChoiceNode }) {
  const open = useViewStore(s => s.open)
  return (
    <div className={styles.rows}>
      {node.options.map((o, i) => {
        if ('include' in o) {
          return (
            <div key={`inc${i}`} className={`${styles.row} ${styles.includeRow}`} title={`Includes the options of ${o.include}${o.when ? `\nwhen ${o.when}` : ''}`}>
              <span className={styles.includeGlyph}>⊕</span>
              <span>include</span>
              <button className={styles.link} onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); open(o.include) }}>{o.include}</button>
              {o.when && <span className={styles.rowWhen} title={`when ${o.when}`}>when</span>}
            </div>
          )
        }
        const tip = `${o.text}${o.when ? `\nwhen ${o.when}` : ''}${o.once ? '\nonce' : ''}${o.do?.length ? `\ndo: ${o.do.length} action(s)` : ''}`
        return (
          <div key={o.uid} className={styles.row} title={tip}>
            <span className={styles.rowIndex}>{i + 1}</span>
            <span className={styles.rowText}>{o.text}</span>
            {o.when && <span className={styles.rowWhen}>when</span>}
            {o.when && o.if_unavailable === 'lock' && <span className={styles.rowBadge} title="shown locked when unavailable">lock</span>}
            {o.once && <span className={styles.rowBadge} title="disappears once picked">once</span>}
            {o.do?.length ? <span className={styles.rowBadge} title="runs actions when picked">do</span> : null}
          </div>
        )
      })}
      <div className={`${styles.row} ${styles.otherwiseRow}`} title="Taken when no option is open">
        <span className={styles.rowMuted}>otherwise</span>
        {node.otherwise === undefined && <span className={styles.rowMuted}>—</span>}
      </div>
    </div>
  )
}

export function SelectRows({ node }: { node: SelectNode }) {
  // without a when, a case is the default of a first-pick Select, and simply eligible in the other modes
  const first = (node.pick ?? 'first') === 'first'
  return (
    <div className={styles.rows}>
      {node.cases.map((c, i) => (
        <div key={i} className={styles.row} title={c.when ? `when ${c.when}` : first ? 'the default case' : 'always eligible'}>
          <span className={styles.rowIndex}>{i + 1}</span>
          {c.when ? <Expr src={c.when} className={styles.rowExpr} /> : <span className={styles.rowMuted}>{first ? 'else' : 'always'}</span>}
          {c.weight !== undefined && <span className={styles.rowBadge} title="weight">×{c.weight}</span>}
        </div>
      ))}
    </div>
  )
}

const OUTCOME_TONE: Record<string, string> = { success: 'good', critical: 'good', failure: 'bad', fumble: 'bad' }

export function CheckRows({ node }: { node: CheckNode }) {
  return (
    <div className={styles.rows}>
      <div className={styles.row}>
        <span className={styles.rowKey}>model</span>
        <span className={styles.rowText}>{node.model}</span>
        <span className={styles.rowBadge} title="retry">{node.retry ?? 'never'}</span>
      </div>
      <div className={styles.row} title={`input ${node.input}\ndifficulty ${node.difficulty}`}>
        <Expr src={node.input} className={styles.rowExpr} />
        <span className={styles.rowMuted}>vs</span>
        <Expr src={node.difficulty} className={styles.rowExprEnd} />
      </div>
      {Object.keys(node.outcomes ?? {}).map(o => (
        <div key={o} className={styles.row}>
          <span className={styles.outcome} data-tone={OUTCOME_TONE[o] ?? 'other'}>{o}</span>
        </div>
      ))}
    </div>
  )
}
