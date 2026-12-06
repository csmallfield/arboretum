/*
 * components/Inspector/ScenarioEditor.tsx — a scenario (§12.1) as an
 * editor: title, start node, partner, roles, typed variable overrides (only
 * values that differ from the default are stored: setting one back to its
 * default removes it), per-entity variables, function mocks keyed by the
 * library's canonical call key (an "add mock" flow picks the function and
 * typed argument values), seen memory via a uid picker that finds lines by
 * their text, the seed, and entities registered at run time (§10.10). ▶
 * plays it.
 */

import { useMemo, useState } from 'react'
import {
  functionCallKey, parseTypeName, pathAt, RUNTIME_ID, scenarioEntities,
  type JsonScalar, type LoadedConversation, type Project, type Scenario, type ScenarioEntity,
} from '@/bdf4'
import { Choice, NumberInput, Picker, ScalarInput, TextInput, Toggle, type PickItem } from '@/components/Fields/Fields'
import { useDiagnosticIndex, useDoc } from '@/hooks/useProject'
import { edits } from '@/store/editActions'
import { usePlayStore } from '@/store/playStore'
import { useViewStore } from '@/store/viewStore'
import { Diagnostics, Head, Muted, Section, Uid } from './members'
import { nodeItems } from './fieldNav'
import styles from './Inspector.module.css'

/** The declared type and default of a variable name (global or <entity>.<per-entity>), against a scenario's entities. */
function variableInfo(project: Project, s: Scenario, name: string): { type: string; default?: JsonScalar } | undefined {
  const g = project.schema.variables.get(name)?.decl
  if (g) return { type: g.type, default: g.default ?? g.mock }
  const dot = name.lastIndexOf('.')
  const head = name.slice(0, dot), v = name.slice(dot + 1)
  const e = scenarioEntities(project.entities, s).entries.get(head)
  const d = e && project.schema.types.get(e.decl.type)?.decl.variables?.[v]
  return d ? { type: d.type, default: e!.decl.variables?.[v] ?? d.default ?? d.mock } : undefined
}

export function ScenarioEditor({ conv, scenario: s }: { conv: LoadedConversation; scenario: Scenario }) {
  const doc = useDoc()!
  const diag = useDiagnosticIndex()
  const project = doc.project
  const a = conv.address
  const f = conv.file
  const set = (member: string, value: unknown, label = 'Edit scenario', coalesce?: string) => edits.setScenarioMember(doc, a, s.uid, member, value, label, coalesce)
  const entities = useMemo(() => scenarioEntities(project.entities, s), [project, s])
  const partnerType = f.partner?.replace(/^ref:/, '')
  const variables: PickItem[] = useMemo(() => {
    const out: PickItem[] = [...project.schema.variables].map(([n, v]) => ({ key: n, label: n, detail: `${v.decl.type} · ${v.decl.owner ?? 'dialogue'}` }))
    for (const [id, e] of entities.entries) {
      for (const [vn, d] of Object.entries(project.schema.types.get(e.decl.type)?.decl.variables ?? {})) out.push({ key: `${id}.${vn}`, label: `${id}.${vn}`, detail: `${d.type} · per ${e.decl.type}` })
    }
    return out.filter(i => !(s.variables && i.key in s.variables))
  }, [project, entities, s.variables])
  const setVar = (name: string, v: JsonScalar | undefined) => {
    const info = variableInfo(project, s, name)
    const next = { ...s.variables }
    if (v === undefined || (info && info.default === v)) delete next[name]
    else next[name] = v
    set('variables', Object.keys(next).length ? next : undefined, 'Edit scenario variable', `${s.uid}:var:${name}`)
  }
  const lines: PickItem[] = useMemo(() => {
    const out: PickItem[] = []
    for (const [uid, h] of project.index.lineByUid) out.push({ key: uid, label: h.line.text || '(empty line)', detail: `${uid} · ${h.conversation.address}` })
    for (const [uid, h] of project.index.nodeByUid) if (h.conversation.address === a) out.push({ key: uid, label: `${h.node.type} node`, detail: uid })
    return out.filter(i => !s.seen?.includes(i.key))
  }, [project, a, s.seen])
  const perPartner = f.memory === 'per_partner'
  return (
    <div data-testid="scenario-inspector">
      <Head swatch="periwinkle" kicker="Scenario" title={s.title ?? s.uid} sub={conv.layoutPath} />
      <Diagnostics list={diag?.index.byScenario.get(s.uid)} />
      <div className={styles.actionsRow}>
        <button className={styles.button} onClick={() => { useViewStore.getState().setPanel('playOpen', true); usePlayStore.getState().play({ kind: 'scenario', conversation: a, scenario: s.uid }) }} data-testid="play-scenario">▶ Play this scenario</button>
        <button className={styles.linkSmall} onClick={() => edits.removeScenarios(doc, a, [s.uid])}>delete</button>
      </div>
      <Section title="Start">
        <Row label="uid"><Uid uid={s.uid} /></Row>
        <Row label="title"><TextInput value={s.title} onCommit={v => set('title', v || undefined, 'Edit scenario title', `${s.uid}:title`)} testId="scenario-title" /></Row>
        <Row label="start"><Picker items={[{ key: '', label: 'the start entry' }, ...nodeItems(f)]} value={s.start ?? ''} onPick={i => set('start', i.key || undefined, 'Change scenario start')} testId="scenario-start" /></Row>
        {partnerType && (
          <Row label="partner">
            <Choice value={s.partner} options={[...entities.entries].filter(([, e]) => e.decl.type === partnerType).map(([id]) => id)} defaultLabel="— none —" onChange={v => set('partner', v, 'Change scenario partner')} testId="scenario-partner" />
          </Row>
        )}
        {Object.entries(f.roles ?? {}).map(([r, t]) => (
          <Row key={r} label={`role ${r}`}>
            <Choice value={s.roles?.[r]} options={[...entities.entries].filter(([, e]) => `ref:${e.decl.type}` === t).map(([id]) => id)} defaultLabel="— chosen in Playtest —"
              onChange={v => { const next = { ...s.roles }; if (v) next[r] = v; else delete next[r]; set('roles', Object.keys(next).length ? next : undefined, 'Change scenario role') }} />
          </Row>
        ))}
        <Row label="seed"><NumberInput value={s.seed} onCommit={v => set('seed', v, 'Edit seed')} placeholder="1" testId="scenario-seed" /></Row>
      </Section>

      <Section title="Variables" count={Object.keys(s.variables ?? {}).length}>
        {Object.entries(s.variables ?? {}).map(([k, v]) => {
          const info = variableInfo(project, s, k)
          return (
            <div key={k} className={styles.editRow} data-testid={`scenario-var-${k}`}>
              <span className={styles.label} title={k}>{k}</span>
              <div className={styles.inline}>
                {info ? <ScalarInput type={info.type} value={v} entities={entities} enums={project.schema.enums} onCommit={x => setVar(k, x)} label={k} /> : <Muted>not a variable</Muted>}
                {info?.default !== undefined && <span className={styles.typeHint}>default {JSON.stringify(info.default)}</span>}
                <button className={styles.linkSmall} onClick={() => setVar(k, undefined)}>remove</button>
              </div>
            </div>
          )
        })}
        <Picker items={variables} onPick={i => { const info = variableInfo(project, s, i.key); const t = info ? parseTypeName(info.type, project.schema) : null; setVar(i.key, t?.k === 'bool' ? !(info?.default ?? false) : t?.k === 'int' || t?.k === 'float' ? Number(info?.default ?? 0) + 1 : t?.k === 'enum' ? project.schema.enums.get(t.name)!.decl.members.find(m => m !== info?.default) ?? '' : t?.k === 'ref' ? [...entities.entries].find(([, e]) => e.decl.type === t.entityType)?.[0] ?? '' : 'x') }} placeholder="+ set a variable" compact testId="scenario-add-var" />
      </Section>

      <Section title="Function results" count={Object.keys(s.functions ?? {}).length}>
        {Object.entries(s.functions ?? {}).map(([k, v]) => {
          const fn = project.schema.functions.get(k.slice(0, k.indexOf('(')))?.decl
          return (
            <div key={k} className={styles.editRow}>
              <span className={styles.label} title={k}>{k}</span>
              <div className={styles.inline}>
                {fn ? <ScalarInput type={fn.returns} value={v} entities={entities} enums={project.schema.enums} onCommit={x => set(pathAt('functions', k), x, 'Edit mock', `${s.uid}:fn:${k}`)} /> : <Muted>unknown function</Muted>}
                <button className={styles.linkSmall} onClick={() => { const next = { ...s.functions }; delete next[k]; set('functions', Object.keys(next).length ? next : undefined, 'Remove mock') }}>remove</button>
              </div>
            </div>
          )
        })}
        <AddMock scenario={s} onAdd={(key, value) => set('functions', { ...s.functions, [key]: value }, 'Add mock')} />
      </Section>

      <Section title="Seen" count={s.seen?.length ?? 0}>
        <div className={styles.tagsRow}>
          {(s.seen ?? []).map(k => {
            const uid = k.split('@')[0]
            const text = project.index.lineByUid.get(uid)?.line.text
            return <span key={k} className={styles.tag} title={k}>{text ? `“${text.slice(0, 32)}${text.length > 32 ? '…' : ''}”` : k}<button className={styles.chipX} onClick={() => { const next = s.seen!.filter(x => x !== k); set('seen', next.length ? next : undefined, 'Remove seen') }} aria-label="remove">×</button></span>
          })}
        </div>
        <Picker items={lines} onPick={i => set('seen', [...(s.seen ?? []), perPartner && s.partner && project.index.lineByUid.get(i.key)?.conversation.address === a ? `${i.key}@${s.partner}` : i.key], 'Mark seen')} placeholder="+ mark a line seen (search its text)" compact testId="scenario-add-seen" />
      </Section>

      <Section title="Registered entities" count={s.entities?.length ?? 0}>
        {(s.entities ?? []).map((e, i) => <EntityRow key={i} e={e} project={project} onChange={x => { const next = [...(s.entities ?? [])]; if (x) next[i] = x; else next.splice(i, 1); set('entities', next.length ? next : undefined, 'Edit registered entity') }} />)}
        <button className={styles.addButton} onClick={() => {
          const type = partnerType ?? [...project.schema.types.keys()][0]
          const fields = Object.fromEntries(Object.entries(project.schema.types.get(type)?.decl.fields ?? {}).map(([k, t]) => [k, t === 'string' ? 'Someone' : t === 'bool' ? false : 0]))
          set('entities', [...(s.entities ?? []), { id: `gen:${type.toLowerCase()}_${(s.entities?.length ?? 0) + 1}`, type, fields }], 'Register an entity')
        }} data-testid="scenario-add-entity">+ register an entity</button>
      </Section>
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className={styles.editRow}><span className={styles.label}>{label}</span><div className={styles.editValue}>{children}</div></div>
}

function EntityRow({ e, project, onChange }: { e: ScenarioEntity; project: Project; onChange: (e: ScenarioEntity | null) => void }) {
  const type = project.schema.types.get(e.type)?.decl
  return (
    <div className={styles.card}>
      <div className={styles.inline}>
        <TextInput value={e.id} mono onCommit={id => onChange({ ...e, id })} validate={v => (RUNTIME_ID.test(v) ? null : 'a runtime id: gen:name')} label="id" />
        <Choice value={e.type} options={[...project.schema.types.keys()]} onChange={t => t && onChange({ ...e, type: t })} />
        <button className={styles.linkSmall} onClick={() => onChange(null)}>remove</button>
      </div>
      {Object.entries(type?.fields ?? {}).map(([k, t]) => (
        <div key={k} className={styles.editRow}><span className={styles.label}>{k}</span><ScalarInput type={t} value={e.fields?.[k]} entities={project.entities} enums={project.schema.enums} onCommit={v => onChange({ ...e, fields: { ...e.fields, [k]: v } })} /></div>
      ))}
      <Toggle checked={!!e.ephemeral} onChange={v => onChange(v ? { ...e, ephemeral: true } : (({ ephemeral: _x, ...rest }) => rest)(e))} label="ephemeral (not saved with the game)" />
    </div>
  )
}

/** Pick a function, give typed argument values: the mock is keyed by the canonical call key. */
function AddMock({ scenario, onAdd }: { scenario: Scenario; onAdd: (key: string, value: JsonScalar) => void }) {
  const doc = useDoc()!
  const project = doc.project
  const [fn, setFn] = useState<string | null>(null)
  const [args, setArgs] = useState<JsonScalar[]>([])
  const entities = scenarioEntities(project.entities, scenario)
  const decl = fn ? project.schema.functions.get(fn)?.decl : undefined
  const key = fn && decl ? functionCallKey(project.schema, entities, fn, args) : undefined
  const fns: PickItem[] = [...project.schema.functions].map(([n, d]) => ({ key: n, label: n, detail: `(${(d.decl.args ?? []).map(x => `${x.name}: ${x.type}`).join(', ')}) → ${d.decl.returns}` }))
  if (!fn) return <Picker items={fns} onPick={i => { setFn(i.key); setArgs([]) }} placeholder="+ mock a function result" compact testId="scenario-add-mock" />
  return (
    <div className={styles.card} data-testid="add-mock">
      <span className={styles.typeHint}>{fn}(…)</span>
      {(decl?.args ?? []).map((x, i) => (
        <div key={x.name} className={styles.editRow}><span className={styles.label}>{x.name}</span>
          <ScalarInput type={x.type} value={args[i]} entities={entities} enums={project.schema.enums} onCommit={v => setArgs(prev => { const n = [...prev]; n[i] = v; return n })} label={x.name} testId={`mock-arg-${x.name}`} />
        </div>
      ))}
      <span className={styles.typeHint}>{key ?? 'give every argument a value of its type'}</span>
      <div className={styles.addRow}>
        <button className={styles.addButton} disabled={!key} onClick={() => { if (key && decl) { onAdd(key, decl.returns === 'bool' ? true : decl.returns === 'int' || decl.returns === 'float' ? 0 : ''); setFn(null) } }} data-testid="add-mock-go">Add {key ?? ''}</button>
        <button className={styles.linkSmall} onClick={() => setFn(null)}>cancel</button>
      </div>
    </div>
  )
}
