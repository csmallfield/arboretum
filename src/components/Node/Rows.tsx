/*
 * components/Node/Rows.tsx — the fixed-height rows that carry output ports:
 * a Choice's options (and its otherwise), a Select's cases, a Check's info
 * rows and outcomes. Each row is exactly --row-h high, so the ports
 * (positioned from editor/graph/shapes.ts) sit on them; long content is
 * ellipsised here and shown in full in the tooltip and the inspector.
 *
 * A click on a row selects its port (auto-connect wires the next node from
 * it; Alt+↑/↓ moves the row); a double-click on an option's text or a case's
 * condition edits it in place.
 */

import { useDraft } from '@/lib/drafts'
import { portsOf, type CheckNode, type ChoiceNode, type SelectNode } from '@/bdf4'
import { modelOutcomesOf } from '@/editor/graph/shapes'
import { Expr } from '@/components/Code/Code'
import { useViewStore } from '@/store/viewStore'
import styles from './Node.module.css'

interface RowProps { address: string; port: string | null }

/** Select a node and one of its ports (a row). */
function pickPort(e: React.MouseEvent, address: string, uid: string, port: string) {
  e.stopPropagation()
  const v = useViewStore.getState()
  v.select([uid], { kind: 'node', address, uid })
  v.selectPort({ uid, port })
}

export function ChoiceRows({ node, address, port }: { node: ChoiceNode } & RowProps) {
  const open = useViewStore(s => s.open)
  return (
    <div className={styles.rows}>
      {node.options.map((o, i) => {
        if ('include' in o) {
          return (
            <div key={o.uid} className={`${styles.row} ${styles.includeRow}`} title={`Includes the options of ${o.include}${o.when ? `\nwhen ${o.when}` : ''}`}>
              <span className={styles.includeGlyph}>⊕</span>
              <span>include</span>
              <button className={styles.link} onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); if (o.include) open(o.include) }}>{o.include || 'choose a topic'}</button>
              {o.when && <span className={styles.rowWhen} title={`when ${o.when}`}>when</span>}
            </div>
          )
        }
        const tip = `${o.text}${o.when ? `\nwhen ${o.when}` : ''}${o.once ? '\nonce' : ''}${o.do?.length ? `\ndo: ${o.do.length} action(s)` : ''}`
        return (
          <div key={o.uid} className={styles.row} title={tip} data-row={o.uid} data-selected={port === `option:${o.uid}` || undefined}
            onClick={e => pickPort(e, address, node.uid, `option:${o.uid}`)}
            onDoubleClick={e => { e.stopPropagation(); useViewStore.getState().editInPlace({ uid: node.uid, kind: 'option', row: o.uid }) }}>
            <span className={styles.rowIndex}>{i + 1}</span>
            <OptionText uid={o.uid} text={o.text} />
            {o.when && <span className={styles.rowWhen}>when</span>}
            {o.when && o.if_unavailable === 'lock' && <span className={styles.rowBadge} title="shown locked when unavailable">lock</span>}
            {o.once && <span className={styles.rowBadge} title="disappears once picked">once</span>}
            {o.do?.length ? <span className={styles.rowBadge} title="runs actions when picked">do</span> : null}
          </div>
        )
      })}
      <div className={`${styles.row} ${styles.otherwiseRow}`} title="Taken when no option is open" data-selected={port === 'otherwise' || undefined} onClick={e => pickPort(e, address, node.uid, 'otherwise')}>
        <span className={styles.rowMuted}>otherwise</span>
        {node.otherwise === undefined && <span className={styles.rowMuted}>—</span>}
      </div>
    </div>
  )
}

export function SelectRows({ node, address, port }: { node: SelectNode } & RowProps) {
  // without a when, a case is the default of a first-pick Select, and simply eligible in the other modes
  const first = (node.pick ?? 'first') === 'first'
  return (
    <div className={styles.rows}>
      {node.cases.map((c, i) => (
        <div key={c.uid} className={styles.row} title={c.when ? `when ${c.when}` : first ? 'the default case' : 'always eligible'} data-row={c.uid} data-selected={port === `case:${c.uid}` || undefined}
          onClick={e => pickPort(e, address, node.uid, `case:${c.uid}`)}
          onDoubleClick={e => { e.stopPropagation(); useViewStore.getState().editInPlace({ uid: node.uid, kind: 'case', row: c.uid }) }}>
          <span className={styles.rowIndex}>{i + 1}</span>
          {c.when ? <Expr src={c.when} className={styles.rowExpr} /> : <span className={styles.rowMuted}>{first ? 'else' : 'always'}</span>}
          {c.weight !== undefined && <span className={styles.rowBadge} title="weight">×{c.weight}</span>}
        </div>
      ))}
    </div>
  )
}

const OUTCOME_TONE: Record<string, string> = { success: 'good', critical: 'good', failure: 'bad', fumble: 'bad' }

export function CheckRows({ node, address, port }: { node: CheckNode } & RowProps) {
  const outcomes = portsOf(node, modelOutcomesOf(node)).map(p => p.label)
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
      {outcomes.map(o => (
        <div key={o} className={styles.row} data-selected={port === `outcome:${o}` || undefined} onClick={e => pickPort(e, address, node.uid, `outcome:${o}`)}>
          <span className={styles.outcome} data-tone={OUTCOME_TONE[o] ?? 'other'}>{o}</span>
        </div>
      ))}
    </div>
  )
}

/** An option's text on its row: the inspector's draft while it is being typed (lib/drafts), else the file's. */
function OptionText({ uid, text }: { uid: string; text: string }) {
  const t = useDraft(uid) ?? text
  return <span className={`${styles.rowText} ${t ? '' : styles.rowEmpty}`}>{t || 'empty — double-click to write'}</span>
}
