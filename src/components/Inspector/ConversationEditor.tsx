/*
 * components/Inspector/ConversationEditor.tsx — the open conversation as an
 * editor (shown when nothing is selected): title, kind (with what blocks a
 * change of kind), partner type, memory, interrupt policy and on_resume,
 * the dispatch block, roles and params (renamed through the library's
 * refactorings, so every use and every caller's binding follows), entries,
 * and the conversation itself: move/rename, duplicate, delete.
 */

import { useState } from 'react'
import { kindBlockers, setAt, type ConversationKind, type LoadedConversation, type Project } from '@/bdf4'
import { Choice, ExprField, NumberInput, Picker, RenameInput, TagsField, TextInput, type PickItem } from '@/components/Fields/Fields'
import { KIND_META } from '@/components/Node/meta'
import { useDiagnosticIndex, useDoc } from '@/hooks/useProject'
import { edits } from '@/store/editActions'
import { toast } from '@/store/toastStore'
import { useViewStore } from '@/store/viewStore'
import { Head, Muted, Section, Target, Uid, UsedBy, Diagnostics } from './members'
import { nodeItems } from './fieldNav'
import { conversationProblems } from './choiceChecks'
import styles from './Inspector.module.css'

export function ConversationEditor({ conv, project }: { conv: LoadedConversation; project: Project }) {
  const doc = useDoc()!
  const diag = useDiagnosticIndex()
  const f = conv.file
  const a = conv.address
  const kind = KIND_META[f.kind ?? 'scene']
  const [pendingKind, setPendingKind] = useState<ConversationKind | null>(null)
  const set = (member: string, value: unknown, label = 'Edit conversation', coalesce?: string) => edits.setConversationMember(doc, a, member, value, label, coalesce)
  const types = [...project.schema.types.keys()].sort()
  const refTypes = types.map(t => ({ value: `ref:${t}`, label: `ref:${t}` }))
  const blockers = pendingKind ? kindBlockers(f, pendingKind) : []
  const report = (r: { ok: boolean; message?: string; report?: string[] }, ok: string) => { if (r.ok) toast.success(r.report?.length ? `${ok} — ${r.report.join('; ')}` : ok); else if (r.message) toast.warning(r.message) }
  const entities: PickItem[] = [
    ...types.map(t => ({ key: t, label: t, detail: 'any entity of this type' })),
    ...[...project.entities.entries].map(([id, e]) => ({ key: id, label: id, detail: e.decl.type })),
  ]
  return (
    <div data-testid="conversation-inspector">
      <Head swatch={kind.swatch} kicker={`${kind.label} conversation`} title={f.title ?? a} sub={conv.path} />
      <Diagnostics list={diag?.index.conversationLevel.get(a)} />
      <Section title="Conversation">
        <Row label="uid"><Uid uid={f.uid} /></Row>
        <Row label="address"><RenameInput value={a} onRename={to => { const r = edits.moveConversation(doc, a, to); report(r, `Moved to ${to}`); if (r.ok) useViewStore.getState().open(to); return r.ok }} label="address" testId="conv-address" /></Row>
        <Row label="title"><TextInput value={f.title} onCommit={v => set('title', v || undefined, 'Edit title', `${f.uid}:title`)} placeholder="untitled" testId="conv-title" /></Row>
        <Row label="kind">
          <div className={styles.stack}>
            <Choice value={pendingKind ?? f.kind} options={['scene', 'topic', 'bark', 'logic'] as const} defaultLabel="scene (default)" testId="conv-kind"
              onChange={k => { const next = (k ?? 'scene') as ConversationKind; if (kindBlockers(f, next).length) setPendingKind(next); else { setPendingKind(null); set('kind', next === 'scene' ? undefined : next, 'Change kind') } }} />
            {pendingKind && blockers.length > 0 && (
              <div className={styles.diag} data-severity="warning">
                <span>Changing to {pendingKind} is blocked by:</span>
                {blockers.map(b => <span key={b}>• {b}</span>)}
                <span className={styles.diagActions}>
                  <button className={styles.fix} onClick={() => { set('kind', pendingKind === 'scene' ? undefined : pendingKind, 'Change kind'); setPendingKind(null) }}>Change anyway</button>
                  <button className={styles.linkSmall} onClick={() => setPendingKind(null)}>Keep {f.kind ?? 'scene'}</button>
                </span>
              </div>
            )}
          </div>
        </Row>
        <Row label="partner"><Choice value={f.partner} options={refTypes} defaultLabel="none declared" onChange={v => set('partner', v, 'Change partner')} testId="conv-partner" /></Row>
        <Row label="memory"><Choice value={f.memory} options={['global', 'per_partner'] as const} defaultLabel="global (default)" onChange={v => set('memory', v === 'global' ? undefined : v, 'Change memory')} /></Row>
        <Row label="interrupt"><Choice value={f.interrupt} options={['abandon', 'suspend', 'never'] as const} defaultLabel="abandon (default)" onChange={v => set('interrupt', v === 'abandon' ? undefined : v, 'Change interrupt policy')} /></Row>
        {(f.interrupt === 'suspend' || f.on_resume) && <Row label="on resume"><Choice value={f.on_resume} options={Object.keys(f.entries)} defaultLabel="— none —" onChange={v => set('on_resume', v, 'Change on_resume')} /></Row>}
        <Row label="nodes"><span className={styles.value}>{f.nodes.length}</span></Row>
      </Section>

      <Section title="Entries" count={Object.keys(f.entries).length}>
        {Object.entries(f.entries).sort(([x], [y]) => (x === 'start' ? -1 : y === 'start' ? 1 : x < y ? -1 : 1)).map(([n, u]) => (
          <div key={n} className={styles.nameRow} data-testid={`entry-${n}`}>
            {n === 'start' ? <span className={styles.label}>start</span> : <RenameInput value={n} onRename={to => { const r = edits.renameEntryEdit(doc, a, n, to); report(r, `Renamed entry ${n} → ${to}`); return r.ok }} label={`entry ${n}`} testId={`entry-${n}-name`} />}
            <div className={styles.inline}>
              <Target uid={u} address={a} label={nodeItems(f).find(i => i.key === u)?.label ?? u} />
              <Picker items={nodeItems(f)} onPick={i => edits.moveEntry(doc, a, n, i.key)} placeholder="→ node" compact label={`point ${n} at a node`} />
              {n !== 'start' && <button className={styles.linkSmall} onClick={() => edits.removeEntry(doc, a, n)}>remove</button>}
            </div>
          </div>
        ))}
        <AddNamed placeholder="new entry name" onAdd={name => report(edits.addEntry(doc, a, name, f.entries.start), `Added entry ${name}`)} testId="add-entry" />
      </Section>

      <Section title="Roles and params">
        {Object.entries(f.roles ?? {}).map(([r, t]) => (
          <div key={`r:${r}`} className={styles.nameRow} data-testid={`role-${r}`}>
            <RenameInput value={r} onRename={to => { const res = edits.renameRoleEdit(doc, a, r, to); report(res, `Renamed role ${r} → ${to}`); return res.ok }} label={`role ${r}`} testId={`role-${r}-name`} />
            <div className={styles.inline}>
              <span className={styles.typeHint}>role</span>
              <Choice value={t} options={refTypes} onChange={v => v && set(`roles.${r}`, v, 'Change role type')} />
              <button className={styles.linkSmall} onClick={() => set(`roles.${r}`, undefined, 'Remove role')}>remove</button>
            </div>
          </div>
        ))}
        {Object.entries(f.params ?? {}).map(([p, d]) => (
          <div key={`p:${p}`} className={styles.nameRow} data-testid={`param-${p}`}>
            <RenameInput value={p} onRename={to => { const res = edits.renameParamEdit(doc, a, p, to); report(res, `Renamed param ${p} → ${to}`); return res.ok }} label={`param ${p}`} testId={`param-${p}-name`} />
            <div className={styles.inline}>
              <span className={styles.typeHint}>param</span>
              <Choice value={d.type} options={['bool', 'int', 'float', 'string', ...project.schema.enums.keys(), ...refTypes.map(x => x.value)]} onChange={v => v && set(`params.${p}`, { type: v }, 'Change param type')} />
              <TextInput value={d.default === undefined ? '' : JSON.stringify(d.default)} mono placeholder="no default" onCommit={v => { if (v === '') set(`params.${p}.default`, undefined, 'Edit default'); else { try { set(`params.${p}.default`, JSON.parse(v), 'Edit default', `${f.uid}:param:${p}`) } catch { /* not JSON yet */ } } }} validate={v => { if (v === '') return null; try { JSON.parse(v); return null } catch { return 'a JSON value: 3, true, "text"' } }} />
              <button className={styles.linkSmall} onClick={() => set(`params.${p}`, undefined, 'Remove param')}>remove</button>
            </div>
          </div>
        ))}
        <div className={styles.addRow}>
          <AddNamed placeholder="new role" onAdd={name => set(`roles.${name}`, refTypes[0]?.value ?? 'ref:Character', `Add role ${name}`)} testId="add-role" />
          <AddNamed placeholder="new param" onAdd={name => set(`params.${name}`, { type: 'int', default: 0 }, `Add param ${name}`)} testId="add-param" />
        </div>
      </Section>

      <Section title="Dispatch">
        {!f.dispatch ? (
          <button className={styles.addButton} disabled={f.kind === 'topic' || f.kind === 'logic'} title={f.kind === 'topic' || f.kind === 'logic' ? `a ${f.kind} is never dispatched` : undefined}
            onClick={() => set('dispatch', { tags: [project.schema.tags.get('dispatch')?.decl[0] ?? 'talk'] }, 'Add dispatch')}>+ dispatch block</button>
        ) : (
          <>
            <Row label="entity"><Picker items={entities} value={f.dispatch.entity} onPick={i => set('dispatch.entity', i.key, 'Change dispatch entity')} placeholder="any entity" testId="dispatch-entity"
              problems={conversationProblems(project, a, 'dispatch', k => setAt(f, 'dispatch.entity', k))} at={{ address: a, path: 'dispatch.entity' }} />{f.dispatch.entity && <button className={styles.linkSmall} onClick={() => set('dispatch.entity', undefined, 'Any entity')}>any</button>}</Row>
            <Row label="tags" path="dispatch.tags"><TagsField dispatch tags={f.dispatch.tags} onChange={t => { if (t?.length) set('dispatch.tags', t, 'Edit dispatch tags'); else toast.warning('A dispatch block needs at least one tag — remove the block instead') }} /></Row>
            <Row label="when" path="dispatch.when"><ExprField address={a} path="dispatch.when" value={f.dispatch.when} optional onCommit={v => set('dispatch.when', v, 'Edit dispatch when', `${f.uid}:dwhen`)} placeholder="always" /></Row>
            <Row label="priority"><NumberInput value={f.dispatch.priority} onCommit={v => set('dispatch.priority', v, 'Edit priority')} placeholder="0" /></Row>
            <button className={styles.linkSmall} onClick={() => set('dispatch', undefined, 'Remove dispatch')}>remove dispatch block</button>
          </>
        )}
      </Section>

      <Section title="Conversation file">
        <div className={styles.addRow}>
          <AddNamed placeholder={`${a}_copy`} label="Duplicate as" onAdd={to => { const r = edits.copyConversation(doc, a, to); report(r, `Duplicated as ${to}`); if (r.ok) useViewStore.getState().open(to) }} testId="duplicate-conv" />
        </div>
        <DeleteConversation address={a} />
      </Section>
      <UsedBy refs={project.index.callers.get(a)} empty="Nothing calls, jumps to or includes it." />
    </div>
  )
}

function Row({ label, children, path }: { label: string; children: React.ReactNode; path?: string }) {
  return <div className={styles.editRow} data-path={path}><span className={styles.label}>{label}</span><div className={styles.editValue}>{children}</div></div>
}

/** A name input with an Add button (entries, roles, params, a copy's address). */
function AddNamed({ placeholder, onAdd, label = 'Add', testId }: { placeholder: string; onAdd: (name: string) => void; label?: string; testId?: string }) {
  const [v, setV] = useState('')
  return (
    <span className={styles.inline}>
      <input className={styles.addInput} value={v} placeholder={placeholder} onChange={e => setV(e.target.value)} data-testid={testId}
        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && v.trim()) { onAdd(v.trim()); setV('') } }} />
      <button className={styles.addButton} disabled={!v.trim()} onClick={() => { onAdd(v.trim()); setV('') }} data-testid={testId ? `${testId}-go` : undefined}>{label}</button>
    </span>
  )
}

function DeleteConversation({ address }: { address: string }) {
  const doc = useDoc()!
  const [refs, setRefs] = useState<string[] | null>(null)
  const del = (force: boolean) => {
    const r = edits.removeConversation(doc, address, force)
    if (!r.ok) { setRefs(r.report ?? []); return }
    toast.action(`Deleted ${address}`, { label: 'Undo', run: () => { doc.undo(); useViewStore.getState().open(address) } }, r.report)
    const other = doc.project.conversations[0]?.address
    if (other) useViewStore.getState().open(other)
  }
  return (
    <div className={styles.stack}>
      <button className={styles.dangerButton} onClick={() => del(false)} data-testid="delete-conv">Delete conversation…</button>
      {refs && (
        <div className={styles.diag} data-severity="error">
          <span>{refs.length} place{refs.length === 1 ? '' : 's'} call, jump to or include it:</span>
          {refs.map(r => <span key={r}>• {r}</span>)}
          <span className={styles.diagActions}>
            <button className={styles.fix} onClick={() => del(true)}>Delete anyway (leave them dangling)</button>
            <button className={styles.linkSmall} onClick={() => setRefs(null)}>Cancel</button>
          </span>
        </div>
      )}
      {!refs && <Muted>Refused while anything references it.</Muted>}
    </div>
  )
}
