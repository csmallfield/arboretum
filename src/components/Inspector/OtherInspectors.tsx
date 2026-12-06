/*
 * components/Inspector/OtherInspectors.tsx — read-only views of everything
 * that is not a node: the conversation (when nothing is selected), a
 * scenario, a schema declaration, an entity and a rule — each with where it
 * is used (the library's project index), every usage a link.
 */

import type { LoadedConversation, Project, Reference, Scenario } from '@/bdf4'
import { KIND_META } from '@/components/Node/meta'
import { useDiagnosticIndex } from '@/hooks/useProject'
import { usePlayStore } from '@/store/playStore'
import { useViewStore, type SchemaSection } from '@/store/viewStore'
import { Diagnostics, ExprValue, Field, Head, Json, Muted, Section, Tags, Target, Uid, UsedBy } from './members'
import styles from './Inspector.module.css'

export function ConversationInspector({ conv, project }: { conv: LoadedConversation; project: Project }) {
  const diag = useDiagnosticIndex()
  const f = conv.file
  const kind = KIND_META[f.kind ?? 'scene']
  return (
    <>
      <Head swatch={kind.swatch} kicker={`${kind.label} conversation`} title={f.title ?? conv.address} sub={conv.path} />
      <Diagnostics list={diag?.index.conversationLevel.get(conv.address)} />
      <Section title="Conversation">
        <Field label="uid"><Uid uid={f.uid} /></Field>
        <Field label="kind">{f.kind ?? 'scene'}</Field>
        <Field label="partner" mono>{f.partner ?? <Muted>none declared</Muted>}</Field>
        <Field label="memory">{f.memory ?? 'global'}</Field>
        <Field label="interrupt">{f.interrupt ?? 'abandon'}{f.on_resume ? ` · on resume: ${f.on_resume}` : ''}</Field>
        <Field label="nodes">{f.nodes.length}</Field>
      </Section>
      <Section title="Entries" count={Object.keys(f.entries).length}>
        {Object.entries(f.entries).map(([n, u]) => <Field key={n} label={n}><Target uid={u} address={conv.address} /></Field>)}
      </Section>
      {(f.roles || f.params) && (
        <Section title="Roles and params">
          {Object.entries(f.roles ?? {}).map(([r, t]) => <Field key={r} label={`role ${r}`} mono>{t}</Field>)}
          {Object.entries(f.params ?? {}).map(([p, d]) => <Field key={p} label={`param ${p}`} mono>{d.type}{d.default !== undefined ? ` = ${JSON.stringify(d.default)}` : ''}</Field>)}
        </Section>
      )}
      {f.dispatch && (
        <Section title="Dispatch">
          <Field label="entity" mono>{f.dispatch.entity ?? <Muted>any</Muted>}</Field>
          <Field label="tags"><Tags tags={f.dispatch.tags} /></Field>
          <Field label="when"><ExprValue src={f.dispatch.when} /></Field>
          <Field label="priority">{f.dispatch.priority ?? 0}</Field>
        </Section>
      )}
      <UsedBy refs={project.index.callers.get(conv.address)} empty="Nothing calls, jumps to or includes it." />
    </>
  )
}

export function ScenarioInspector({ conv, scenario }: { conv: LoadedConversation; scenario: Scenario }) {
  const diag = useDiagnosticIndex()
  const entries = (m: Record<string, unknown> | undefined) => Object.entries(m ?? {})
  return (
    <>
      <Head swatch="periwinkle" kicker="Scenario" title={scenario.title ?? scenario.uid} sub={conv.layoutPath} />
      <Diagnostics list={diag?.index.byScenario.get(scenario.uid)} />
      <div className={styles.actionsRow}>
        <button className={styles.button} onClick={() => { useViewStore.getState().setPanel('playOpen', true); usePlayStore.getState().play({ kind: 'scenario', conversation: conv.address, scenario: scenario.uid }) }}>▶ Play this scenario</button>
      </div>
      <Section title="Start">
        <Field label="uid"><Uid uid={scenario.uid} /></Field>
        <Field label="start"><Target uid={scenario.start ?? conv.file.entries.start} address={conv.address} label={scenario.start ?? 'start entry'} /></Field>
        <Field label="partner" mono>{scenario.partner ?? <Muted>none</Muted>}</Field>
        {entries(scenario.roles).map(([r, e]) => <Field key={r} label={`role ${r}`} mono>{String(e)}</Field>)}
        <Field label="seed">{scenario.seed ?? <Muted>1</Muted>}</Field>
      </Section>
      <Section title="Variables" count={entries(scenario.variables).length}>
        {entries(scenario.variables).length ? entries(scenario.variables).map(([k, v]) => <Field key={k} label={k} mono><Json value={v} /></Field>) : <Muted>none</Muted>}
      </Section>
      <Section title="Function results" count={entries(scenario.functions).length}>
        {entries(scenario.functions).length ? entries(scenario.functions).map(([k, v]) => <Field key={k} label={k} mono><Json value={v} /></Field>) : <Muted>none</Muted>}
      </Section>
      <Section title="Seen" count={scenario.seen?.length ?? 0}>
        {scenario.seen?.length ? <span className={styles.tags}>{scenario.seen.map(k => <span key={k} className={styles.tag}>{k}</span>)}</span> : <Muted>none</Muted>}
      </Section>
      {scenario.note && <Section title="Note"><span className={styles.note}>{scenario.note}</span></Section>}
    </>
  )
}

export function SchemaInspector({ project, section, name }: { project: Project; section: SchemaSection; name: string }) {
  const s = project.schema
  const where = (d: { file: string; path: string } | undefined) => d ? `${d.file} · ${d.path}` : ''
  switch (section) {
    case 'variables': {
      const d = s.variables.get(name)
      if (!d) return <Gone what={name} />
      const v = d.decl
      return (
        <>
          <Head swatch={v.owner === 'game' ? 'teal' : 'violet'} kicker={`${v.owner === 'game' ? 'game-owned' : 'dialogue-owned'} variable`} title={name} sub={where(d)} />
          <Section title="Declaration">
            <Field label="type" mono>{v.type}</Field>
            <Field label="owner">{v.owner ?? 'dialogue'}</Field>
            {v.owner === 'game' ? <Field label="access">{v.access ?? 'read'}</Field> : <Field label="scope">{v.scope ?? 'save'}</Field>}
            {v.default !== undefined && <Field label="default"><Json value={v.default} /></Field>}
            {v.mock !== undefined && <Field label="mock"><Json value={v.mock} /></Field>}
            {v.doc && <Field label="doc"><span className={styles.note}>{v.doc}</span></Field>}
          </Section>
          <UsedBy refs={project.index.uses.variables.get(name)} />
        </>
      )
    }
    case 'types': {
      const d = s.types.get(name)
      if (!d) return <Gone what={name} />
      const refs: Reference[] = []
      for (const v of Object.keys(d.decl.variables ?? {})) refs.push(...(project.index.uses.entityVariables.get(`${name}.${v}`) ?? []))
      return (
        <>
          <Head swatch="amber" kicker="entity type" title={name} sub={where(d)} />
          <Section title="Type">
            <Field label="speaks">{d.decl.speaks ? 'yes' : 'no'}</Field>
            {Object.entries(d.decl.fields ?? {}).map(([f, t]) => <Field key={f} label={`field ${f}`} mono>{t}</Field>)}
          </Section>
          <Section title="Per-entity variables" count={Object.keys(d.decl.variables ?? {}).length}>
            {Object.entries(d.decl.variables ?? {}).map(([v, decl]) => (
              <Field key={v} label={v} mono>{decl.type} · {decl.owner ?? 'dialogue'}{decl.default !== undefined ? ` = ${JSON.stringify(decl.default)}` : ''}{decl.mock !== undefined ? ` (mock ${JSON.stringify(decl.mock)})` : ''}</Field>
            ))}
          </Section>
          <Section title="Entities" count={[...project.entities.entries.values()].filter(e => e.decl.type === name).length}>
            <span className={styles.tags}>{[...project.entities.entries].filter(([, e]) => e.decl.type === name).map(([id]) => (
              <button key={id} className={styles.tagLink} onClick={() => useViewStore.getState().inspect({ kind: 'entity', id })}>{id}</button>
            ))}</span>
          </Section>
          <UsedBy refs={refs} empty="No per-entity variable of this type is used." />
        </>
      )
    }
    case 'enums': {
      const d = s.enums.get(name)
      if (!d) return <Gone what={name} />
      const vars = [...s.variables].filter(([, v]) => v.decl.type === name).map(([n]) => n)
      return (
        <>
          <Head swatch="ochre" kicker={d.decl.ordered ? 'ordered enum' : 'enum'} title={name} sub={where(d)} />
          <Section title="Members" count={d.decl.members.length}>
            <span className={styles.tags}>{d.decl.members.map(m => <span key={m} className={styles.tag}>{name}.{m}</span>)}</span>
          </Section>
          <Section title="Variables of this type" count={vars.length}>
            {vars.length ? <span className={styles.tags}>{vars.map(v => <button key={v} className={styles.tagLink} onClick={() => useViewStore.getState().inspect({ kind: 'schema', section: 'variables', name: v })}>{v}</button>)}</span> : <Muted>none</Muted>}
          </Section>
        </>
      )
    }
    case 'functions': {
      const d = s.functions.get(name)
      if (!d) return <Gone what={name} />
      return (
        <>
          <Head swatch="sky" kicker="function (game)" title={`${name}(${(d.decl.args ?? []).map(a => a.name).join(', ')})`} sub={where(d)} />
          <Section title="Signature">
            {(d.decl.args ?? []).map(a => <Field key={a.name} label={a.name} mono>{a.type}</Field>)}
            <Field label="returns" mono>{d.decl.returns}</Field>
            <Field label="mock"><ExprValue src={d.decl.mock} /></Field>
            {d.decl.doc && <Field label="doc"><span className={styles.note}>{d.decl.doc}</span></Field>}
          </Section>
          <UsedBy refs={project.index.uses.functions.get(name)} />
        </>
      )
    }
    case 'commands': {
      const d = s.commands.get(name)
      if (!d) return <Gone what={name} />
      return (
        <>
          <Head swatch="sage" kicker={d.decl.blocking ? 'blocking command' : 'command'} title={name} sub={where(d)} />
          <Section title="Arguments" count={(d.decl.args ?? []).length}>
            {(d.decl.args ?? []).map(a => <Field key={a.name} label={a.name} mono>{a.type}</Field>)}
            <Field label="blocking">{d.decl.blocking ? 'yes — dialogue waits for it' : 'no'}</Field>
            {d.decl.doc && <Field label="doc"><span className={styles.note}>{d.decl.doc}</span></Field>}
          </Section>
          <UsedBy refs={project.index.uses.commands.get(name)} />
        </>
      )
    }
    case 'checkModels': {
      const d = s.checkModels.get(name)
      if (!d) return <Gone what={name} />
      const refs: Reference[] = []
      for (const c of project.conversations) c.file.nodes.forEach((n, i) => { if (n.type === 'check' && n.model === name) refs.push({ conversation: c.address, file: c.path, uid: n.uid, path: `nodes[${i}]` }) })
      return (
        <>
          <Head swatch="rose" kicker="check model" title={name} sub={where(d)} />
          <Section title="Model">
            <Field label="roll" mono>{d.decl.roll ?? <Muted>none</Muted>}</Field>
            <Field label="compare"><ExprValue src={d.decl.compare} /></Field>
            <Field label="outcomes">{d.decl.outcomes.join(', ')}</Field>
            {d.decl.pass && <Field label="pass">{d.decl.pass}</Field>}
            {d.decl.fail && <Field label="fail">{d.decl.fail}</Field>}
            {Object.entries(d.decl.auto ?? {}).map(([o, e]) => <Field key={o} label={`auto ${o}`}><ExprValue src={e} /></Field>)}
          </Section>
          <UsedBy refs={refs} />
        </>
      )
    }
    case 'tags': {
      const d = s.tags.get(name)
      if (!d) return <Gone what={name} />
      return (
        <>
          <Head swatch="slate" kicker="tag namespace" title={name} sub={where(d)} />
          <Section title="Tags" count={d.decl.length}>
            <span className={styles.tags}>{d.decl.map(t => <span key={t} className={styles.tag}>{name === 'dispatch' ? t : `${name}:${t}`}</span>)}</span>
          </Section>
        </>
      )
    }
  }
}

export function EntityInspector({ project, id }: { project: Project; id: string }) {
  const d = project.entities.entries.get(id)
  if (!d) return <Gone what={id} />
  const refs = [...(project.index.uses.entities.get(id) ?? []), ...(project.index.uses.speakers.get(id) ?? [])]
  return (
    <>
      <Head swatch="amber" kicker={`${d.decl.type}${d.decl.player ? ' · the player (pc)' : ''}`} title={typeof d.decl.fields?.name === 'string' ? d.decl.fields.name : id} sub={`${id} · ${d.file}`} />
      <Section title="Fields">
        {Object.entries(d.decl.fields ?? {}).map(([k, v]) => <Field key={k} label={k}><Json value={v} /></Field>)}
      </Section>
      <Section title="Variable overrides" count={Object.keys(d.decl.variables ?? {}).length}>
        {Object.keys(d.decl.variables ?? {}).length ? Object.entries(d.decl.variables!).map(([k, v]) => <Field key={k} label={k}><Json value={v} /></Field>) : <Muted>none — the type's defaults</Muted>}
      </Section>
      {d.decl.note && <Section title="Note"><span className={styles.note}>{d.decl.note}</span></Section>}
      <UsedBy refs={refs} empty="Not named in any expression, text or speaker." />
    </>
  )
}

export function RuleInspector({ project, name }: { project: Project; name: string }) {
  const d = project.schema.rules.get(name)
  if (!d) return <Gone what={name} />
  const uses = project.index.ruleUses.get(name)
  return (
    <>
      <Head swatch="sage" kicker="rule" title={`${name}(${(d.decl.params ?? []).map(p => p.name).join(', ')})`} sub={`${d.file} · returns ${d.decl.returns}`} />
      <Section title="Rule">
        {(d.decl.params ?? []).map(p => <Field key={p.name} label={`param ${p.name}`} mono>{p.type}</Field>)}
        <Field label="returns" mono>{d.decl.returns}</Field>
        <Field label="expr"><ExprValue src={d.decl.expr} /></Field>
        {d.decl.doc && <Field label="doc"><span className={styles.note}>{d.decl.doc}</span></Field>}
      </Section>
      {uses && (
        <Section title="Reads">
          {uses.variables.length > 0 && <Field label="variables"><Tags tags={uses.variables} /></Field>}
          {uses.entityVariables.length > 0 && <Field label="per entity"><Tags tags={uses.entityVariables} /></Field>}
          {uses.functions.length > 0 && <Field label="functions"><Tags tags={uses.functions} /></Field>}
          {uses.rules.length > 0 && <Field label="rules"><Tags tags={uses.rules} /></Field>}
          {uses.entities.length > 0 && <Field label="entities"><Tags tags={uses.entities} /></Field>}
        </Section>
      )}
      <UsedBy refs={project.index.uses.rules.get(name)} />
    </>
  )
}

function Gone({ what }: { what: string }) {
  return <p className={styles.empty}>“{what}” is no longer in the project.</p>
}
