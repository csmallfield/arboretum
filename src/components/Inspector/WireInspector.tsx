/*
 * components/Inspector/WireInspector.tsx — the selected wire: which row of
 * which node it leaves (an option's text, a case's condition, an outcome)
 * and the node it reaches, with go to source / target, insert a node in
 * the middle (one undo step: source → new node → old target, placed
 * between them; edits.insertOnWire) and delete.
 */

import { portsOf, type NodeType } from '@/bdf4'
import { NODE_META } from '@/components/Node/meta'
import { edits } from '@/store/editActions'
import { useDoc } from '@/hooks/useProject'
import { connectPort } from '@/store/editActions'
import { useViewStore } from '@/store/viewStore'
import { Field, Head, Section } from './members'
import styles from './Inspector.module.css'

const INSERTABLE: NodeType[] = ['line', 'choice', 'do', 'select', 'check']

const nodeLabel = (n: { type: string; uid: string; variants?: { text: string }[] }) => `${NODE_META[n.type as NodeType]?.label ?? n.type}${n.variants?.[0]?.text ? ` “${n.variants[0].text.slice(0, 40)}”` : ''}`

export function WireInspector({ address, wire }: { address: string; wire: string }) {
  const doc = useDoc()
  const [from, port] = wire.split('>')
  const conv = doc?.project.index.conversationByAddress.get(address)
  const src = conv?.file.nodes.find(n => n.uid === from)
  if (!doc || !conv || !src) return null
  const outcomes = src.type === 'check' ? doc.project.schema.checkModels.get(src.model)?.decl.outcomes : undefined
  const p = portsOf(src, outcomes).find(x => x.id === port)
  const target = p?.target ? conv.file.nodes.find(n => n.uid === p.target) : undefined
  const view = useViewStore.getState()
  const insert = (type: NodeType) => {
    if (!p?.target) return
    const created = edits.insertOnWire(doc, address, from, port, type).created?.[0]
    if (created) { view.select([created], { kind: 'node', address, uid: created }); view.reveal(created) }
  }
  return (
    <div data-testid="wire-inspector">
      <Head swatch="periwinkle" kicker="wire" title={p?.label ?? port} sub={`${from} → ${p?.target ?? '—'}`} />
      <Section title="From">
        <Field label="node"><button className={styles.link} onClick={() => view.open(address, from)} data-testid="wire-go-source">{nodeLabel(src as never)}</button></Field>
        <Field label="row">{p?.kind === 'next' ? 'next' : `${p?.kind}: ${p?.label}`}</Field>
      </Section>
      <Section title="To">
        <Field label="node">{target ? <button className={styles.link} onClick={() => view.open(address, target.uid)} data-testid="wire-go-target">{nodeLabel(target as never)}</button> : '—'}</Field>
      </Section>
      <Section title="Insert a node here">
        <div className={styles.tags}>{INSERTABLE.map(t => <button key={t} className={styles.tagLink} onClick={() => insert(t)} data-testid={`wire-insert-${t}`}>{NODE_META[t].label}</button>)}</div>
      </Section>
      <div className={styles.actionsRow}><button className={styles.button} onClick={() => { connectPort(from, port, undefined); view.selectWire(null) }} data-testid="wire-delete">Delete wire</button></div>
    </div>
  )
}
