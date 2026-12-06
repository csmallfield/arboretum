/*
 * components/Node/Bodies.tsx — the free-height part of each node below its
 * header and rows: a Line's speaker and variants, a Do's actions, a Call's or
 * Jump's target and bindings, an End's result. Never moves a port.
 *
 * A Line shows its first variant in full; further variants are collapsed
 * to a count and expand in place (view state, not saved). Double-click a
 * variant's text to edit it in place (InPlace.tsx).
 */

import { useDraft } from '@/lib/drafts'
import { useState } from 'react'
import type { CallNode, EndNode, JumpNode, LineNode } from '@/bdf4'
import { Expr, Text } from '@/components/Code/Code'
import { useProject } from '@/hooks/useProject'
import { useSpeakerLabel } from '@/hooks/useSpeakerLabel'
import { useViewStore } from '@/store/viewStore'
import { ActionLine, WhenChip } from './Chips'
import styles from './Node.module.css'

export function LineBody({ node }: { node: LineNode }) {
  const [expanded, setExpanded] = useState(false)
  const speaker = useSpeakerLabel(node.speaker)
  const [first, ...rest] = node.variants
  return (
    <>
      <div className={styles.speaker} data-kind={speaker.kind} title={speaker.kind === 'role' ? `speaker: ${node.speaker} (role, param or partner)` : `speaker: ${node.speaker}`}>{speaker.label}</div>
      {first && <Variant v={first} onEdit={() => useViewStore.getState().editInPlace({ uid: node.uid, kind: 'variant', index: 0 })} />}
      {rest.length > 0 && (
        <button className={styles.moreVariants} onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); setExpanded(x => !x) }}>
          {expanded ? '▾' : '▸'} {rest.length} more variant{rest.length === 1 ? '' : 's'}
        </button>
      )}
      {expanded && rest.map((v, i) => <Variant key={v.uid} v={v} onEdit={() => useViewStore.getState().editInPlace({ uid: node.uid, kind: 'variant', index: i + 1 })} />)}
    </>
  )
}

function Variant({ v, onEdit }: { v: LineNode['variants'][number]; onEdit: () => void }) {
  const draft = useDraft(v.uid)
  const text = draft ?? v.text
  return (
    <div className={styles.variant} onDoubleClick={e => { e.stopPropagation(); onEdit() }} title="Double-click to edit">
      {v.when && <WhenChip src={v.when} />}
      {text ? <Text src={text} className={styles.text} /> : <span className={styles.rowEmpty}>empty — double-click to write</span>}
      {v.direction && <div className={styles.direction}>({v.direction})</div>}
    </div>
  )
}

export function DoBody({ node }: { node: { do: LineNode['do'] } }) {
  if (!node.do?.length) return <div className={styles.rowMuted}>no actions yet</div>
  return <div className={styles.actions}>{node.do.map((a, i) => <ActionLine key={i} a={a} />)}</div>
}

export function TargetBody({ node }: { node: CallNode | JumpNode }) {
  const open = useViewStore(s => s.open)
  const project = useProject()
  const local = node.target.startsWith('#')
  const target = local ? undefined : project?.index.conversationByAddress.get(node.target)
  const goto = () => {
    if (!node.target) { useViewStore.getState().setPickTarget(node.uid); return }
    if (local) useViewStore.getState().focus(node.target.slice(1))
    else open(node.target, target && node.entry ? target.file.entries[node.entry] : undefined)
  }
  return (
    <>
      <div className={styles.targetRow}>
        <span className={styles.rowKey}>{node.type === 'call' ? 'calls' : 'to'}</span>
        <button className={styles.link} onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); goto() }} title={local ? 'Go to the node' : `Open ${node.target}`}>
          {node.target || 'choose a target'}
        </button>
        {node.entry && <span className={styles.rowBadge} title="entry">{node.entry}</span>}
      </div>
      {target?.file.title && <div className={styles.targetTitle}>{target.file.title}</div>}
      {node.partner && <div className={styles.binding}><span className={styles.rowKey}>partner</span> <Expr src={node.partner} /></div>}
      {Object.entries(node.args ?? {}).map(([k, v]) => <div key={k} className={styles.binding}><span className={styles.rowKey}>{k}</span> <Expr src={v} /></div>)}
    </>
  )
}

export function EndBody({ node }: { node: EndNode }) {
  return node.result !== undefined
    ? <div className={styles.binding}><span className={styles.rowKey}>result</span> <span className={styles.result}>{node.result}</span></div>
    : <div className={styles.rowMuted}>no result</div>
}
