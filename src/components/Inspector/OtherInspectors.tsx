/*
 * components/Inspector/OtherInspectors.tsx — read-only views of what phase 2
 * does not edit yet: a schema declaration, an entity and a rule — each with
 * where it is used (the library's project index), every usage a link. (The
 * conversation and scenario editors are ConversationEditor/ScenarioEditor.)
 */

import type { Project, Reference } from '@/bdf4'
import { useViewStore, type SchemaSection } from '@/store/viewStore'
import { ExprValue, Field, Head, Json, Muted, Section, Tags, UsedBy } from './members'
import styles from './Inspector.module.css'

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
