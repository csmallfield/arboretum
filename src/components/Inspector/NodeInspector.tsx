/*
 * components/Inspector/NodeInspector.tsx — every member of the selected
 * node, legibly: identity, gate, the type's own members (variants with line
 * uids, translators' context and actors' direction; options and include
 * rows; cases; the check; the call; the result), actions, routing (click a
 * target to go to it), tags, note, and the node's diagnostics inline.
 */

import type { LoadedConversation, Node } from '@/bdf4'
import { NODE_META } from '@/components/Node/meta'
import { useDiagnosticIndex } from '@/hooks/useProject'
import { usePlayStore } from '@/store/playStore'
import { useViewStore } from '@/store/viewStore'
import { Actions, Diagnostics, ExprValue, Field, Head, Json, Muted, Section, Tags, Target, TextValue, Uid } from './members'
import styles from './Inspector.module.css'

export function NodeInspector({ conv, node }: { conv: LoadedConversation; node: Node }) {
  const diag = useDiagnosticIndex()
  const meta = NODE_META[node.type]
  const a = conv.address
  const entries = Object.entries(conv.file.entries).filter(([, u]) => u === node.uid).map(([n]) => n)
  return (
    <>
      <Head swatch={meta.swatch} kicker={`${meta.label} node`} title={summary(node)} sub={<>{a}{entries.length ? ` · entry ${entries.join(', ')}` : ''}</>} />
      <Diagnostics list={diag?.index.byNode.get(node.uid)} />
      <div className={styles.actionsRow}>
        <button className={styles.button} onClick={() => { useViewStore.getState().setPanel('playOpen', true); usePlayStore.getState().play({ kind: 'node', conversation: a, node: node.uid }) }}>▶ Play from here</button>
      </div>
      <Section title="Node">
        <Field label="uid"><Uid uid={node.uid} /></Field>
        <Field label="when"><ExprValue src={node.when} /></Field>
      </Section>
      <TypeMembers conv={conv} node={node} />
      {node.type !== 'do' && <Section title="Actions (do)"><Actions actions={node.do} /></Section>}
      <Section title="Notes">
        <Field label="tags"><Tags tags={node.tags} /></Field>
        <Field label="note">{node.note ? <span className={styles.note}>{node.note}</span> : <Muted>none</Muted>}</Field>
      </Section>
    </>
  )
}

function summary(n: Node): string {
  switch (n.type) {
    case 'line': { const t = n.variants[0]?.text ?? 'Line'; return t.length > 64 ? `${t.slice(0, 62)}…` : t }
    case 'choice': return `${n.options.length} option${n.options.length === 1 ? '' : 's'}`
    case 'select': return `${n.cases.length} case${n.cases.length === 1 ? '' : 's'}`
    case 'check': return `${n.model} check`
    case 'call': return `call ${n.target}`
    case 'jump': return `jump ${n.target}`
    case 'do': return `${n.do.length} action${n.do.length === 1 ? '' : 's'}`
    case 'end': return n.result !== undefined ? `end · ${n.result}` : 'end'
  }
}

function TypeMembers({ conv, node }: { conv: LoadedConversation; node: Node }) {
  const a = conv.address
  const open = useViewStore(s => s.open)
  switch (node.type) {
    case 'line':
      return (
        <Section title="Line" count={node.variants.length}>
          <Field label="speaker" mono>{node.speaker}</Field>
          <Field label="pick">{node.pick ?? 'first'}</Field>
          {node.variants.map((v, i) => (
            <div key={v.uid} className={styles.card}>
              <div className={styles.cardHead}><span>variant {i + 1}</span><Uid uid={v.uid} /></div>
              {v.when && <Field label="when"><ExprValue src={v.when} /></Field>}
              <TextValue src={v.text} />
              {v.direction && <Field label="direction"><span className={styles.note}>{v.direction}</span></Field>}
              {v.context && <Field label="context"><span className={styles.note}>{v.context}</span></Field>}
              {v.tags?.length ? <Field label="tags"><Tags tags={v.tags} /></Field> : null}
              {v.note && <Field label="note"><span className={styles.note}>{v.note}</span></Field>}
            </div>
          ))}
          <Field label="next"><Target uid={node.next} address={a} /></Field>
        </Section>
      )
    case 'choice':
      return (
        <Section title="Options" count={node.options.length}>
          {node.options.map((o, i) => !('include' in o) ? (
            <div key={o.uid} className={styles.card}>
              <div className={styles.cardHead}><span>option {i + 1}{o.once ? ' · once' : ''}{o.when ? ` · ${o.if_unavailable ?? 'hide'} when unavailable` : ''}</span><Uid uid={o.uid} /></div>
              {o.when && <Field label="when"><ExprValue src={o.when} /></Field>}
              <TextValue src={o.text} />
              {o.direction && <Field label="direction"><span className={styles.note}>{o.direction}</span></Field>}
              {o.context && <Field label="context"><span className={styles.note}>{o.context}</span></Field>}
              {o.do?.length ? <Field label="do"><Actions actions={o.do} /></Field> : null}
              {o.tags?.length ? <Field label="tags"><Tags tags={o.tags} /></Field> : null}
              <Field label="next"><Target uid={o.next} address={a} /></Field>
            </div>
          ) : (
            <div key={`inc${i}`} className={styles.card}>
              <div className={styles.cardHead}><span>row {i + 1} · include</span></div>
              <Field label="include"><button className={styles.link} onClick={() => open(o.include)}>{o.include}</button></Field>
              {o.when && <Field label="when"><ExprValue src={o.when} /></Field>}
              {o.note && <Field label="note"><span className={styles.note}>{o.note}</span></Field>}
            </div>
          ))}
          <Field label="otherwise"><Target uid={node.otherwise} address={a} /></Field>
        </Section>
      )
    case 'select':
      return (
        <Section title="Cases" count={node.cases.length}>
          <Field label="pick">{node.pick ?? 'first'}</Field>
          {node.cases.map((c, i) => (
            <div key={i} className={styles.card}>
              <div className={styles.cardHead}><span>case {i + 1}{c.weight !== undefined ? ` · weight ${c.weight}` : ''}</span></div>
              <Field label="when">{c.when ? <ExprValue src={c.when} /> : <Muted>default</Muted>}</Field>
              {c.note && <Field label="note"><span className={styles.note}>{c.note}</span></Field>}
              <Field label="next"><Target uid={c.next} address={a} /></Field>
            </div>
          ))}
        </Section>
      )
    case 'check':
      return (
        <Section title="Check">
          <Field label="model" mono>{node.model}</Field>
          <Field label="input"><ExprValue src={node.input} /></Field>
          <Field label="difficulty"><ExprValue src={node.difficulty} /></Field>
          <Field label="retry">{node.retry ?? 'never'}</Field>
          {Object.entries(node.outcomes ?? {}).map(([o, t]) => <Field key={o} label={`→ ${o}`}><Target uid={t} address={a} /></Field>)}
        </Section>
      )
    case 'call': case 'jump': {
      const local = node.target.startsWith('#')
      return (
        <Section title={node.type === 'call' ? 'Call' : 'Jump'}>
          <Field label="target">
            {local ? <Target uid={node.target.slice(1)} address={a} label={node.target} /> : <button className={styles.link} onClick={() => open(node.target)}>{node.target}</button>}
          </Field>
          <Field label="entry">{node.entry ?? <Muted>start</Muted>}</Field>
          <Field label="partner">{node.partner ? <ExprValue src={node.partner} /> : <Muted>passed on</Muted>}</Field>
          {Object.entries(node.args ?? {}).map(([k, v]) => <Field key={k} label={`arg ${k}`}><ExprValue src={v} /></Field>)}
          {node.type === 'call' && <Field label="next"><Target uid={node.next} address={a} /></Field>}
        </Section>
      )
    }
    case 'do':
      return <Section title="Actions"><Actions actions={node.do} /><Field label="next"><Target uid={node.next} address={a} /></Field></Section>
    case 'end':
      return <Section title="End"><Field label="result">{node.result !== undefined ? <Json value={node.result} /> : <Muted>none (returns '')</Muted>}</Field></Section>
  }
}
