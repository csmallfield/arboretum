/*
 * components/Node/Chips.tsx — the compact chips nodes show for their gate,
 * actions and tags: `when` (a condition), `do` (assignments and commands,
 * one per line, with blocking / deferred badges) and tags.
 */

import type { Action } from '@/bdf4'
import { Expr } from '@/components/Code/Code'
import { useProject } from '@/hooks/useProject'
import styles from './Node.module.css'

export function WhenChip({ src }: { src: string }) {
  return <div className={styles.chipWhen} title={`when ${src}`}><span className={styles.chipKey}>when</span><Expr src={src} className={styles.chipExpr} /></div>
}

/** One action in a line: `set x += e` or `cmd(args)` with badges. */
export function ActionLine({ a }: { a: Action }) {
  const project = useProject()
  if (a.set !== undefined) {
    return <div className={styles.action}><span className={styles.actionSet}>{a.set}</span> <span className={styles.actionOp}>{a.op ?? '='}</span> <Expr src={a.to ?? ''} /></div>
  }
  const blocking = project?.schema.commands.get(a.cmd ?? '')?.decl.blocking === true
  const waits = blocking && a.wait !== false && a.at !== 'end'
  const args = Object.entries(a.args ?? {})
  return (
    <div className={styles.action}>
      <span className={styles.actionCmd}>{a.cmd}</span>
      <span className={styles.actionArgs}>({args.map(([k, v], i) => <span key={k}>{i > 0 ? ', ' : ''}{k}: <Expr src={v} /></span>)})</span>
      {waits && <span className={styles.badgeBlocking} title="blocking: dialogue waits for it">waits</span>}
      {blocking && a.wait === false && <span className={styles.badgeSoft} title="blocking in the schema, but wait: false">no wait</span>}
      {a.at === 'end' && <span className={styles.badgeDeferred} title="deferred: runs when the dialogue closes">at end</span>}
    </div>
  )
}

export function DoChip({ actions }: { actions: Action[] }) {
  return (
    <div className={styles.chipDo}>
      <span className={styles.chipKey}>do</span>
      <div className={styles.actions}>{actions.map((a, i) => <ActionLine key={i} a={a} />)}</div>
    </div>
  )
}

export function TagsChip({ tags }: { tags: string[] }) {
  return <div className={styles.tags}>{tags.map(t => <span key={t} className={styles.tag}>{t}</span>)}</div>
}
