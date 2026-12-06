/*
 * components/Inspector/NodeInspector.tsx — the selected node as an editor:
 * every member of every node type, built from the typed field components
 * (components/Fields). Each change is one edit (store/editActions.ts →
 * editor/doc/edits.ts); typing in one field is one undo step.
 *
 *   top        the node's diagnostics, each with "go to field" (fields carry
 *              data-path); "reached from" (inbound wires and entries); ▶ play
 *   node       uid, when
 *   per type   Line: speaker, pick, variants · Choice: options and include rows,
 *              otherwise · Select: pick, cases · Check: model (outcomes follow),
 *              input, difficulty, retry · Call/Jump: target, entry, args per
 *              declared param and role, partner · Do: actions · End: result
 *   actions    the node's `do` list (every type but Do, whose list is its body)
 *   notes      tags from the declared namespaces, note
 *
 * Components never keep the Workspace's conversation object across renders
 * (it is updated in place): everything is read from `conv.file` each render.
 */

import { useEffect, useMemo, useState } from 'react'
import {
  isOption, newCase, retargetNode, setAt, newOption, newVariant, parseExpr, portsOf, walkExpr,
  type ChoiceNode, type ConversationFile, type LoadedConversation, type Node, type Project,
} from '@/bdf4'
import { NODE_META } from '@/components/Node/meta'
import { Choice, ExprField, NumberInput, Picker, RowShell, TagsField, TextField, TextInput, Toggle, type PickItem } from '@/components/Fields/Fields'
import { uidsFor } from '@/editor/doc/edits'
import { useDiagnosticIndex, useDoc } from '@/hooks/useProject'
import { edits, quickFix } from '@/store/editActions'
import { usePlayStore } from '@/store/playStore'
import { useViewStore } from '@/store/viewStore'
import { ActionsEditor } from './ActionsEditor'
import { nodeProblems } from './choiceChecks'
import { goToField, nodeItems, summary } from './fieldNav'
import { Head, Muted, Section, Target, Uid } from './members'
import styles from './Inspector.module.css'

type Set_ = (member: string, value: unknown, label?: string, coalesce?: string) => void

/** Edits of one node, by member path inside it. */
function useNodeSetter(address: string, uid: string): Set_ {
  const doc = useDoc()
  return (member, value, label = 'Edit', coalesce) => { if (doc) edits.setNodeMember(doc, address, uid, member, value, label, coalesce) }
}

export function NodeInspector({ conv, node }: { conv: LoadedConversation; node: Node }) {
  const doc = useDoc()
  const diag = useDiagnosticIndex()
  const meta = NODE_META[node.type]
  const a = conv.address
  const file = conv.file
  const index = file.nodes.findIndex(n => n.uid === node.uid)
  const base = `nodes[${index}]`
  const set = useNodeSetter(a, node.uid)
  const entries = Object.entries(file.entries).filter(([, u]) => u === node.uid).map(([n]) => n)
  const list = diag?.index.byNode.get(node.uid) ?? []
  const roles = Object.keys(file.roles ?? {})
  const [allDiags, setAllDiags] = useState(false)
  if (!doc) return null
  const shown = allDiags ? list : list.slice(0, 3)
  return (
    <div data-testid="node-inspector" data-node-type={node.type}>
      <Head swatch={meta.swatch} kicker={`${meta.label} node`} title={summary(node)} sub={<>{a}{entries.length ? ` · entry ${entries.join(', ')}` : ''}</>} />
      {list.length > 0 && (
        <div className={styles.diags} data-testid="node-diagnostics">
          {shown.map((d, i) => (
            <div key={i} className={styles.diag} data-severity={d.severity}>
              <span className={styles.diagCode}>{d.code}</span>
              <span>{d.message}</span>
              <span className={styles.diagActions}>
                {d.path && <button className={styles.linkSmall} onClick={() => goToField(d.path!)}>go to field</button>}
                {edits.fixesFor(doc, d).map((f, fi) => <button key={fi} className={styles.fix} onClick={() => quickFix(d, fi)} data-testid="quick-fix">{f.label}</button>)}
              </span>
            </div>
          ))}
          {list.length > shown.length && <button className={styles.linkSmall} onClick={() => setAllDiags(true)}>show {list.length - shown.length} more</button>}
        </div>
      )}
      <div className={styles.actionsRow}>
        <button className={styles.button} onClick={() => { useViewStore.getState().setPanel('playOpen', true); usePlayStore.getState().play({ kind: 'node', conversation: a, node: node.uid }) }}>▶ Play from here</button>
      </div>
      <ReachedFrom file={file} uid={node.uid} address={a} entries={entries} />
      <Section title="Node">
        <Row label="uid"><Uid uid={node.uid} /></Row>
        {node.type !== 'check' && node.type !== 'jump' && node.type !== 'end' && (
          <Row label="when" path={`${base}.when`}><ExprField address={a} path={`${base}.when`} value={node.when} optional onCommit={v => set('when', v, 'Edit when', `${node.uid}:when`)} placeholder="always" label="when" testId="field-when" /></Row>
        )}
      </Section>
      <TypeEditor conv={conv} node={node} base={base} set={set} project={doc.project} />
      {node.type !== 'do' && (
        <Section title="Actions (do)">
          <ActionsEditor address={a} path={`${base}.do`} actions={node.do} onChange={v => set('do', v, 'Edit actions')} roles={roles} partner={!!file.partner} testId="node-actions" />
        </Section>
      )}
      <Section title="Notes">
        <Row label="tags" path={`${base}.tags`}><TagsField tags={node.tags} onChange={t => set('tags', t, 'Edit tags')} /></Row>
        <Row label="note"><TextInput value={node.note} onCommit={v => set('note', v || undefined, 'Edit note', `${node.uid}:note`)} placeholder="a writer's note (never shipped)" /></Row>
      </Section>
    </div>
  )
}

function Row({ label, children, path, required }: { label: string; children: React.ReactNode; path?: string; required?: boolean }) {
  return (
    <div className={styles.editRow} data-path={path}>
      <span className={styles.label}>{label}{required && <span className={styles.required} title="required">*</span>}</span>
      <div className={styles.editValue}>{children}</div>
    </div>
  )
}

const trim = (s: string) => (s.length > 28 ? `${s.slice(0, 26)}…` : s)

/** Inbound wires (which port of which node), entries and scenarios that start here; each a link. */
function ReachedFrom({ file, uid, address, entries }: { file: ConversationFile; uid: string; address: string; entries: string[] }) {
  const doc = useDoc()
  const inbound = useMemo(() => {
    const out: { from: string; label: string }[] = []
    for (const n of file.nodes) {
      for (const p of portsOf(n, n.type === 'check' ? doc?.project.schema.checkModels.get(n.model)?.decl.outcomes : undefined)) {
        if (p.target === uid) {
          const what = p.kind === 'next' ? (n.type === 'line' ? `“${trim(n.variants[0]?.text ?? '')}”` : summary(n)) : p.kind === 'option' ? `“${trim(p.label)}”` : p.label
          out.push({ from: n.uid, label: `${NODE_META[n.type].label} · ${what}` })
        }
      }
    }
    return out
  }, [file, uid, doc])
  const scenarios = doc?.project.index.conversationByAddress.get(address)?.layout?.scenarios?.filter(s => s.start === uid) ?? []
  return (
    <Section title="Reached from" count={inbound.length + entries.length + scenarios.length}>
      {inbound.length + entries.length + scenarios.length === 0 ? <Muted>nothing — this node is unreachable</Muted> : (
        <div className={styles.inbound} data-testid="reached-from">
          {entries.map(e => <span key={e} className={styles.entryChip}>{e === 'start' ? '▶ start' : `▷ ${e}`}</span>)}
          {inbound.map((r, i) => <button key={i} className={styles.inboundLink} onClick={() => useViewStore.getState().open(address, r.from)}>{r.label} <span className={styles.uidSmall}>{r.from}</span></button>)}
          {scenarios.map(s => <button key={s.uid} className={styles.inboundLink} onClick={() => useViewStore.getState().select([s.uid], { kind: 'scenario', address, uid: s.uid })}>scenario “{s.title ?? s.uid}”</button>)}
        </div>
      )}
    </Section>
  )
}

/** A routing member: its target (a link), a picker to set it to any node of this conversation, and clear. */
/**
 * A routing member: its target (a link), a picker to set it to any node of this conversation, and clear. Nodes that would make a
 * flow problem if picked (a loop with no content) are marked in the picker.
 */
function RouteField({ address, file, node, member, value, onChange, testId }: { address: string; file: ConversationFile; node: Node; member: string; value: string | undefined; onChange: (uid: string | undefined) => void; testId?: string }) {
  const doc = useDoc()
  const items = useMemo(() => nodeItems(file), [file])
  const problems = doc ? nodeProblems(doc.project, address, node, member, k => setAt(node, member, k), true) : undefined
  const at = { address, path: `nodes[${file.nodes.findIndex(n => n.uid === node.uid)}].${member}` }
  return (
    <div className={styles.inline}>
      {value ? <Target uid={value} address={address} label={items.find(i => i.key === value)?.label ?? value} /> : <span className={styles.open} title="An open port — drag a wire from it on the canvas, or pick a node">open</span>}
      <Picker items={items} value={undefined} onPick={i => onChange(i.key)} placeholder="→ node" compact testId={testId} label="route to a node" problems={problems} at={at} />
      {value && <button className={styles.linkSmall} onClick={() => onChange(undefined)} aria-label="clear">clear</button>}
    </div>
  )
}

function TypeEditor({ conv, node, base, set, project }: { conv: LoadedConversation; node: Node; base: string; set: Set_; project: Project }) {
  const a = conv.address
  const file = conv.file
  const doc = useDoc()!
  const gen = () => uidsFor(doc)
  // drag a row by its handle onto another row to move it there (Line variants, Select cases)
  const [drag, setDrag] = useState<number | null>(null)
  const dropOn = (list: string) => (i: number) => { if (drag !== null && drag !== i) edits.moveNodeRow(doc, a, node.uid, list, drag, i); setDrag(null) }
  switch (node.type) {
    case 'line': {
      const speakers = speakerItems(project, file)
      return (
        <Section title="Line" count={node.variants.length}>
          <Row label="speaker" path={`${base}.speaker`} required><Picker items={speakers} value={node.speaker} onPick={i => set('speaker', i.key, 'Change speaker')} testId="field-speaker" label="speaker"
            problems={nodeProblems(project, a, node, 'speaker', k => ({ ...node, speaker: k }))} at={{ address: a, path: `${base}.speaker` }} /></Row>
          <Row label="pick"><Choice value={node.pick} options={['first', 'sequence', 'cycle', 'shuffle', 'random']} defaultLabel="first (default)" onChange={v => set('pick', v === 'first' ? undefined : v, 'Change pick')} label="pick" testId="field-pick" /></Row>
          <div className={styles.list}>
            {node.variants.map((v, i) => (
              <RowShell key={v.uid} index={i} testId={`variant-${i}`} onDragStart={setDrag} onDropAt={dropOn('variants')}
                title={<><span>variant {i + 1}</span><Uid uid={v.uid} /></>}
                onUp={i > 0 ? () => edits.moveNodeRow(doc, a, node.uid, 'variants', i, i - 1) : undefined}
                onDown={i < node.variants.length - 1 ? () => edits.moveNodeRow(doc, a, node.uid, 'variants', i, i + 1) : undefined}
                onRemove={node.variants.length > 1 ? () => set('variants', node.variants.filter((_, j) => j !== i), 'Remove variant') : undefined}>
                <div data-path={`${base}.variants[${i}].text`}><TextField address={a} path={`${base}.variants[${i}].text`} value={v.text} onCommit={t => set(`variants[${i}].text`, t ?? '', 'Edit text', `${v.uid}:text`)} label={`variant ${i + 1} text`} testId={`variant-${i}-text`} draftKey={v.uid} /></div>
                <Row label="when" path={`${base}.variants[${i}].when`}><ExprField address={a} path={`${base}.variants[${i}].when`} value={v.when} optional onCommit={w => set(`variants[${i}].when`, w, 'Edit when', `${v.uid}:when`)} placeholder="always" testId={`variant-${i}-when`} /></Row>
                <Row label="direction"><TextInput value={v.direction} onCommit={t => set(`variants[${i}].direction`, t || undefined, 'Edit direction', `${v.uid}:dir`)} placeholder="for the actor" /></Row>
                <Row label="context"><TextInput value={v.context} onCommit={t => set(`variants[${i}].context`, t || undefined, 'Edit context', `${v.uid}:ctx`)} placeholder="for the translator" /></Row>
                <Row label="tags"><TagsField tags={v.tags} onChange={t => set(`variants[${i}].tags`, t, 'Edit tags')} /></Row>
              </RowShell>
            ))}
            <div className={styles.addRow}><button className={styles.addButton} onClick={() => set('variants', [...node.variants, newVariant(gen())], 'Add variant')} data-testid="add-variant">+ variant</button></div>
          </div>
          <Row label="next" path={`${base}.next`}><RouteField address={a} file={file} node={node} member={'next'} value={node.next} onChange={u => set('next', u, u ? 'Connect' : 'Disconnect')} /></Row>
        </Section>
      )
    }
    case 'choice': return <ChoiceEditor conv={conv} node={node} base={base} set={set} project={project} />
    case 'select': {
      const random = node.pick === 'random'
      return (
        <Section title="Cases" count={node.cases.length}>
          <Row label="pick"><Choice value={node.pick} options={['first', 'sequence', 'cycle', 'shuffle', 'random']} defaultLabel="first (default)" onChange={v => set('pick', v === 'first' ? undefined : v, 'Change pick')} testId="field-select-pick" /></Row>
          <div className={styles.list}>
            {node.cases.map((c, i) => (
              <RowShell key={c.uid} index={i} testId={`case-${i}`} onDragStart={setDrag} onDropAt={dropOn('cases')}
                title={<span>case {i + 1}{c.when === undefined ? ((node.pick ?? 'first') === 'first' ? ' · default' : ' · always') : ''}</span>}
                onUp={i > 0 ? () => edits.moveNodeRow(doc, a, node.uid, 'cases', i, i - 1) : undefined}
                onDown={i < node.cases.length - 1 ? () => edits.moveNodeRow(doc, a, node.uid, 'cases', i, i + 1) : undefined}
                onRemove={node.cases.length > 1 ? () => set('cases', node.cases.filter((_, j) => j !== i), 'Remove case') : undefined}
                selected={useViewStore.getState().port?.port === `case:${c.uid}`}>
                <Row label="when" path={`${base}.cases[${i}].when`}><ExprField address={a} path={`${base}.cases[${i}].when`} value={c.when} optional onCommit={w => set(`cases[${i}].when`, w, 'Edit case', `${c.uid}:when`)} placeholder="default (no condition)" testId={`case-${i}-when`} /></Row>
                {random && <Row label="weight"><NumberInput value={c.weight} int={false} onCommit={w => set(`cases[${i}].weight`, w, 'Edit weight')} placeholder="1" /></Row>}
                <Row label="next" path={`${base}.cases[${i}].next`}><RouteField address={a} file={file} node={node} member={`cases[${i}].next`} value={c.next} onChange={u => set(`cases[${i}].next`, u, u ? 'Connect' : 'Disconnect')} /></Row>
              </RowShell>
            ))}
            <div className={styles.addRow}>
              <button className={styles.addButton} onClick={() => set('cases', [...node.cases.filter(c => c.when !== undefined), newCase(gen(), 'true'), ...node.cases.filter(c => c.when === undefined)], 'Add case')} data-testid="add-case">+ case</button>
              {!node.cases.some(c => c.when === undefined) && <button className={styles.addButton} onClick={() => set('cases', [...node.cases, newCase(gen())], 'Add default case')}>+ default case</button>}
            </div>
          </div>
        </Section>
      )
    }
    case 'check': {
      const models: PickItem[] = [...project.schema.checkModels].map(([n, m]) => ({ key: n, label: n, detail: m.decl.outcomes.join(' · ') }))
      const outcomes = project.schema.checkModels.get(node.model)?.decl.outcomes ?? []
      return (
        <Section title="Check">
          <Row label="model" path={`${base}.model`} required><Picker items={models} value={node.model} testId="field-model" at={{ address: a, path: `${base}.model` }}
            problems={nodeProblems(project, a, node, 'model', k => withModel(project, node, k))}
            onPick={i => edits.replaceNode(doc, a, node.uid, n => withModel(project, n as typeof node, i.key), 'Change check model')} /></Row>
          <Row label="input" path={`${base}.input`} required><ExprField address={a} path={`${base}.input`} value={node.input} onCommit={v => set('input', v ?? '0', 'Edit input', `${node.uid}:input`)} testId="field-input" /></Row>
          <Row label="difficulty" path={`${base}.difficulty`} required><ExprField address={a} path={`${base}.difficulty`} value={node.difficulty} onCommit={v => set('difficulty', v ?? '0', 'Edit difficulty', `${node.uid}:difficulty`)} testId="field-difficulty" /></Row>
          <Row label="retry"><Choice value={node.retry} options={['never', 'always', 'after_change']} defaultLabel="never (default)" onChange={v => set('retry', v === 'never' ? undefined : v, 'Change retry')} /></Row>
          {outcomes.map(o => <Row key={o} label={`→ ${o}`} path={`${base}.outcomes.${o}`}><RouteField address={a} file={file} node={node} member={`outcomes.${o}`} value={node.outcomes?.[o]} onChange={u => set(`outcomes.${o}`, u, u ? 'Connect' : 'Disconnect')} /></Row>)}
        </Section>
      )
    }
    case 'call': case 'jump': return <TargetEditor conv={conv} node={node} base={base} set={set} project={project} />
    case 'do':
      return (
        <Section title="Actions" count={node.do.length}>
          <ActionsEditor address={a} path={`${base}.do`} actions={node.do} required onChange={v => set('do', v ?? [], 'Edit actions')} roles={Object.keys(file.roles ?? {})} partner={!!file.partner} testId="do-actions" />
          <Row label="next" path={`${base}.next`}><RouteField address={a} file={file} node={node} member={'next'} value={node.next} onChange={u => set('next', u, u ? 'Connect' : 'Disconnect')} /></Row>
        </Section>
      )
    case 'end': {
      const offered = resultsCallersBranchOn(project, a)
      return (
        <Section title="End">
          <Row label="result" path={`${base}.result`}>
            <div className={styles.stack}>
              <TextInput value={node.result} mono onCommit={v => set('result', v || undefined, 'Edit result', `${node.uid}:result`)} placeholder="none (returns '')" testId="field-result" />
              {offered.length > 0 && <span className={styles.tagsRow}>{offered.map(r => <button key={r} className={styles.tagLink} onClick={() => set('result', r, 'Edit result')}>{r}</button>)}</span>}
            </div>
          </Row>
        </Section>
      )
    }
  }
}

/** A Check with another model: its outcome wires kept by outcome name where the new model has it. */
function withModel(project: Project, node: Extract<Node, { type: 'check' }>, model: string): Node {
  const next = project.schema.checkModels.get(model)?.decl.outcomes ?? []
  const kept = Object.fromEntries(Object.entries(node.outcomes ?? {}).filter(([o]) => next.includes(o)))
  return { ...node, model, outcomes: Object.keys(kept).length ? kept : undefined } as Node
}

function speakerItems(project: Project, file: ConversationFile): PickItem[] {
  const out: PickItem[] = []
  const speaks = (t: string) => project.schema.types.get(t)?.decl.speaks === true
  const partner = file.partner?.replace(/^ref:/, '')
  if (partner && speaks(partner)) out.push({ key: 'partner', label: 'partner', detail: `the partner · ${partner}` })
  for (const [r, t] of Object.entries(file.roles ?? {})) if (speaks(t.replace(/^ref:/, ''))) out.push({ key: r, label: r, detail: `role · ${t}` })
  for (const [p, d] of Object.entries(file.params ?? {})) if (d.type.startsWith('ref:') && speaks(d.type.slice(4))) out.push({ key: p, label: p, detail: `param · ${d.type}` })
  if (project.entities.player) out.push({ key: 'pc', label: 'pc', detail: 'the player' })
  for (const [id, e] of project.entities.entries) if (speaks(e.decl.type)) out.push({ key: id, label: id, detail: `${e.decl.type}${typeof e.decl.fields?.name === 'string' ? ` · ${e.decl.fields.name}` : ''}` })
  return out
}

/** Results that callers of this conversation branch on (`result == 'x'` in the node a Call continues to). */
function resultsCallersBranchOn(project: Project, address: string): string[] {
  const out = new Set<string>()
  for (const r of project.index.callers.get(address) ?? []) {
    if (r.kind !== 'call' || !r.conversation) continue
    const caller = project.index.conversationByAddress.get(r.conversation)?.file
    const call = caller?.nodes.find(n => n.uid === r.uid)
    const next = call?.type === 'call' ? caller!.nodes.find(n => n.uid === call.next) : undefined
    const srcs: string[] = []
    if (next?.type === 'select') for (const c of next.cases) if (c.when) srcs.push(c.when)
    if (next?.when) srcs.push(next.when)
    for (const s of srcs) {
      const p = parseExpr(s)
      if (!p.ok) continue
      walkExpr(p.expr, e => {
        if (e.k === 'binary' && (e.op === '==' || e.op === '!=')) {
          const [x, y] = [e.left, e.right]
          if (x.k === 'name' && x.name === 'result' && y.k === 'string') out.add(y.value)
          if (y.k === 'name' && y.name === 'result' && x.k === 'string') out.add(x.value)
        }
      })
    }
  }
  return [...out].sort()
}

function ChoiceEditor({ conv, node, base, set, project }: { conv: LoadedConversation; node: ChoiceNode; base: string; set: Set_; project: Project }) {
  const a = conv.address
  const file = conv.file
  const doc = useDoc()!
  const port = useViewStore(s => s.port)
  const [drag, setDrag] = useState<number | null>(null)
  const dropOn = (i: number) => { if (drag !== null && drag !== i) edits.moveNodeRow(doc, a, node.uid, 'options', drag, i); setDrag(null) }
  const topics: PickItem[] = useMemo(() => project.conversations.filter(c => {
    const f = c.file
    const start = f.nodes.find(n => n.uid === f.entries.start)
    return f.kind === 'topic' && start?.type === 'choice' && !start.options.some(o => 'include' in o) && !f.roles && !Object.values(f.params ?? {}).some(p => p.default === undefined) && c.address !== a
  }).map(c => ({ key: c.address, label: c.address, detail: c.file.title })), [project, a])
  return (
    <Section title="Options" count={node.options.length}>
      <div className={styles.list}>
        {node.options.map((o, i) => {
          const op = `${base}.options[${i}]`
          const up = i > 0 ? () => edits.moveNodeRow(doc, a, node.uid, 'options', i, i - 1) : undefined
          const down = i < node.options.length - 1 ? () => edits.moveNodeRow(doc, a, node.uid, 'options', i, i + 1) : undefined
          const remove = node.options.length > 1 ? () => set('options', node.options.filter((_, j) => j !== i), 'Remove option') : undefined
          if (!isOption(o)) {
            const target = project.index.conversationByAddress.get(o.include)?.file
            const start = target?.nodes.find(n => n.uid === target.entries.start)
            return (
              <RowShell key={o.uid} index={i} onUp={up} onDown={down} onRemove={remove} testId={`option-${i}`} title={<span>row {i + 1} · include</span>} onDragStart={setDrag} onDropAt={dropOn}>
                <Row label="topic" path={`${op}.include`} required><Picker items={topics} value={o.include} onPick={t => set(`options[${i}].include`, t.key, 'Change include')} testId={`include-${i}-topic`} placeholder="choose a topic set"
                  problems={nodeProblems(project, a, node, `options[${i}].include`, k => setAt(node, `options[${i}].include`, k))} at={{ address: a, path: `${op}.include` }} /></Row>
                <Row label="when" path={`${op}.when`}><ExprField address={a} path={`${op}.when`} value={o.when} optional onCommit={w => set(`options[${i}].when`, w, 'Edit when', `${o.uid}:when`)} placeholder="always" /></Row>
                {start?.type === 'choice' && <div className={styles.preview} data-testid={`include-${i}-preview`}>{start.options.filter(isOption).map(x => <span key={x.uid}>• {x.text || '(empty)'}{x.once ? ' · once' : ''}</span>)}</div>}
              </RowShell>
            )
          }
          return (
            <RowShell key={o.uid} index={i} onUp={up} onDown={down} onRemove={remove} testId={`option-${i}`} selected={port?.port === `option:${o.uid}`} onDragStart={setDrag} onDropAt={dropOn}
              title={<><span>option {i + 1}</span><Uid uid={o.uid} /></>}>
              <div data-path={`${op}.text`}><TextField address={a} path={`${op}.text`} value={o.text} onCommit={t => set(`options[${i}].text`, t ?? '', 'Edit option', `${o.uid}:text`)} label={`option ${i + 1} text`} testId={`option-${i}-text`} draftKey={o.uid} /></div>
              <Row label="when" path={`${op}.when`}><ExprField address={a} path={`${op}.when`} value={o.when} optional onCommit={w => set(`options[${i}].when`, w, 'Edit when', `${o.uid}:when`)} placeholder="always offered" testId={`option-${i}-when`} /></Row>
              <div className={styles.inline}>
                <Toggle checked={!!o.once} onChange={v => set(`options[${i}].once`, v || undefined, v ? 'Once' : 'Not once')} label="once" testId={`option-${i}-once`} />
                {o.when !== undefined && <Choice value={o.if_unavailable} options={[{ value: 'hide', label: 'hide when unavailable' }, { value: 'lock', label: 'show locked' }]} defaultLabel="hide when unavailable" onChange={v => set(`options[${i}].if_unavailable`, v === 'hide' ? undefined : v, 'If unavailable')} testId={`option-${i}-unavailable`} />}
              </div>
              <details className={styles.details} open={!!o.do?.length}>
                <summary>do ({o.do?.length ?? 0})</summary>
                <ActionsEditor address={a} path={`${op}.do`} actions={o.do} onChange={v => set(`options[${i}].do`, v, 'Edit actions')} roles={Object.keys(file.roles ?? {})} partner={!!file.partner} testId={`option-${i}-actions`} />
              </details>
              <Row label="tags"><TagsField tags={o.tags} onChange={t => set(`options[${i}].tags`, t, 'Edit tags')} /></Row>
              <Row label="next" path={`${op}.next`}><RouteField address={a} file={file} node={node} member={`options[${i}].next`} value={o.next} onChange={u => set(`options[${i}].next`, u, u ? 'Connect' : 'Disconnect')} /></Row>
            </RowShell>
          )
        })}
        <div className={styles.addRow}>
          <button className={styles.addButton} onClick={() => set('options', [...node.options, newOption(uidsFor(doc))], 'Add option')} data-testid="add-option">+ option</button>
          <button className={styles.addButton} onClick={() => set('options', [...node.options, { uid: uidsFor(doc)('k'), include: topics[0]?.key ?? '' }], 'Add include')} data-testid="add-include">+ include</button>
        </div>
      </div>
      <Row label="otherwise" path={`${base}.otherwise`}><RouteField address={a} file={file} node={node} member={'otherwise'} value={node.otherwise} onChange={u => set('otherwise', u, u ? 'Connect' : 'Disconnect')} /></Row>
    </Section>
  )
}

function TargetEditor({ conv, node, base, set, project }: { conv: LoadedConversation; node: Extract<Node, { type: 'call' | 'jump' }>; base: string; set: Set_; project: Project }) {
  const a = conv.address
  const file = conv.file
  const doc = useDoc()!
  const pickTarget = useViewStore(s => s.pickTarget)
  const local = node.type === 'jump' && node.target.startsWith('#')
  const fromLogic = file.kind === 'logic'
  const targets: PickItem[] = useMemo(() => project.conversations
    .filter(c => (fromLogic ? c.file.kind === 'logic' : c.file.kind !== 'logic' || node.type === 'call'))
    .map(c => ({ key: c.address, label: c.address, detail: `${c.file.kind ?? 'scene'}${c.file.title ? ` · ${c.file.title}` : ''}` })), [project, fromLogic, node.type])
  const target = local ? undefined : project.index.conversationByAddress.get(node.target)?.file
  const bindings = target ? [
    ...Object.entries(target.params ?? {}).map(([n, p]) => ({ name: n, type: p.type, required: p.default === undefined, kind: 'param', def: p.default })),
    ...Object.entries(target.roles ?? {}).map(([n, t]) => ({ name: n, type: t, required: true, kind: 'role', def: undefined })),
  ].sort((x, y) => (x.name < y.name ? -1 : 1)) : []
  useEffect(() => { if (pickTarget === node.uid) return () => useViewStore.getState().setPickTarget(null) }, [pickTarget, node.uid])
  // the library's retargeting (bindings kept or filled): the same transform the target picker's checks judge
  const retarget = (address: string) => edits.replaceNode(doc, a, node.uid, n => retargetNode(project, n, address), `Target ${address}`)
  return (
    <Section title={node.type === 'call' ? 'Call' : 'Jump'}>
      {node.type === 'jump' && <Row label="to"><Choice value={local ? 'local' : 'conversation'} options={[{ value: 'conversation', label: 'a conversation' }, { value: 'local', label: 'a node here (#uid)' }]} onChange={v => set('target', v === 'local' ? `#${file.entries.start}` : '', 'Change jump')} /></Row>}
      {local ? (
        <Row label="node" path={`${base}.target`} required><Picker items={nodeItems(file)} value={node.target.slice(1)} onPick={i => set('target', `#${i.key}`, 'Change jump')} testId="field-jump-node"
          problems={nodeProblems(project, a, node, 'target', k => ({ ...node, target: `#${k}` }), true)} at={{ address: a, path: `${base}.target` }} /></Row>
      ) : (
        <>
          <Row label="target" path={`${base}.target`} required>
            <div className={styles.inline}>
              <Picker items={targets} value={node.target || undefined} onPick={i => retarget(i.key)} placeholder="choose a conversation" testId="field-target" open={pickTarget === node.uid} onClose={() => useViewStore.getState().setPickTarget(null)} label="target conversation"
                problems={nodeProblems(project, a, node, 'target', k => retargetNode(project, node, k))} at={{ address: a, path: `${base}.target` }} />
              {node.target && target && <button className={styles.linkSmall} onClick={() => useViewStore.getState().open(node.target)}>open</button>}
            </div>
          </Row>
          {target && <Row label="entry"><Choice value={node.entry} options={Object.keys(target.entries).filter(e => e !== 'start')} defaultLabel="start (default)" onChange={v => set('entry', v, 'Change entry')} testId="field-entry" /></Row>}
          {bindings.map(b => (
            <Row key={b.name} label={`${b.kind} ${b.name}`} path={`${base}.args.${b.name}`} required={b.required}>
              <ExprField address={a} path={`${base}.args.${b.name}`} value={node.args?.[b.name]} optional={!b.required}
                onCommit={v => set(`args.${b.name}`, v, 'Edit argument', `${node.uid}:arg:${b.name}`)}
                placeholder={b.def !== undefined ? `default ${JSON.stringify(b.def)}` : b.type} testId={`arg-${b.name}`} />
            </Row>
          ))}
          {target?.partner && <Row label="partner" path={`${base}.partner`}><ExprField address={a} path={`${base}.partner`} value={node.partner} optional onCommit={v => set('partner', v, 'Edit partner', `${node.uid}:partner`)} placeholder="passed on" testId="field-call-partner" /></Row>}
        </>
      )}
      {node.type === 'call' && <Row label="next" path={`${base}.next`}><RouteField address={a} file={file} node={node} member={'next'} value={node.next} onChange={u => set('next', u, u ? 'Connect' : 'Disconnect')} /></Row>}
    </Section>
  )
}
