/*
 * components/Docs/TypesDoc.tsx — entity types: speaks, fields (name and
 * type; adding or retyping one keeps every entity's values complete),
 * per-entity variables (the same form as global variables, game-owned
 * ones included), the entities of the type. Every rename rewrites its uses.
 */

import { findUsages, renameEntityType, renameEntityVariable, renameField, setAt, type EntityTypeDecl, type VariableDecl } from '@/bdf4'
import { RenameInput, TextInput, Toggle } from '@/components/Fields/Fields'
import { addDecl, addField, declared, filesOf, newVariable, refactor, removeDecl, removeEntityVariable, removeField, setDecl, setFieldType } from '@/editor/doc/declEdits'
import { useDiagnosticIndex, useDoc } from '@/hooks/useProject'
import { ask } from '@/store/dialogStore'
import { useViewStore } from '@/store/viewStore'
import { chooseFile, deleteWithUsages, Diagnostics, DocShell, IDENT, nameCheck, Row, run, Sect, severityUnder, styles, TypeSelect, typeOptions, Usages, useDiagnosticsUnder, useUsages } from './common'
import { VariableForm } from './VariableForm'

export function TypesDoc() {
  const doc = useDoc()
  const diag = useDiagnosticIndex()
  const selected = useViewStore(s => s.docItem.types)
  const usages = useUsages(selected ? { kind: 'entityType', name: selected } : null)
  const d = doc && selected ? declared(doc, 'types').get(selected) : undefined
  const diags = useDiagnosticsUnder(d?.file, d?.path ?? '')
  if (!doc) return null
  const items = [...declared(doc, 'types')].sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, x]) => {
    const t = x.decl as EntityTypeDecl
    return { key: n, label: n, meta: `${[...doc.project.entities.entries.values()].filter(e => e.decl.type === n).length} entities${t.speaks ? ' · speaks' : ''}`, severity: severityUnder(diag?.index.byFile.get(x.file), x.path) }
  })
  const add = async () => {
    const r = await chooseFile('schema', 'New entity type', [{ key: 'name', label: 'name', validate: nameCheck(IDENT, v => doc.project.schema.types.has(v)) }, { key: 'speaks', label: 'speaks', options: ['yes', 'no'] }])
    if (r && run(addDecl(doc, r.path, 'types', r.values.name, { ...(r.values.speaks === 'yes' ? { speaks: true } : {}), fields: { name: 'string' } } satisfies EntityTypeDecl))) useViewStore.getState().selectDocItem('types', r.values.name)
  }
  const t = d?.decl as EntityTypeDecl | undefined
  const set = (next: EntityTypeDecl, label: string, co?: string) => run(setDecl(doc, 'types', selected!, next, label, co))
  return (
    <DocShell kind="types" title="Entity types" items={items} selected={selected} actions={<button className={styles.primary} onClick={add} data-testid="add-type">+ Entity type</button>}>
      {t && d && selected ? (
        <>
          <div className={styles.detailHead}><span className={styles.detailTitle}>{selected}</span><span className={styles.file}>{d.file}</span></div>
          <Row label="name"><RenameInput value={selected} label="type name" onRename={to => { const ok = run(refactor(doc, renameEntityType(doc.project, filesOf(doc), selected, to), `Rename ${selected} → ${to}`), `Renamed ${selected} → ${to}`); if (ok) useViewStore.getState().selectDocItem('types', to); return ok }} /></Row>
          <Row label="speaks"><Toggle checked={!!t.speaks} label={t.speaks ? 'its entities may speak lines' : 'cannot speak'} onChange={v => set({ ...t, speaks: v || undefined }, `${selected} ${v ? 'speaks' : 'does not speak'}`)} testId="type-speaks" /></Row>
          <Row label="doc"><TextInput value={t.doc} onCommit={v => set({ ...t, doc: v || undefined }, `Edit ${selected} doc`, `${d.path}.doc`)} label="doc" /></Row>
          <Sect title="Fields" count={Object.keys(t.fields ?? {}).length} />
          {Object.entries(t.fields ?? {}).map(([f, ft]) => (
            <div key={f} className={styles.listRow}>
              <RenameInput value={f} label={`field ${f}`} testId={`field-${f}`} onRename={to => run(refactor(doc, renameField(doc.project, filesOf(doc), selected, f, to), `Rename ${selected}.${f} → ${to}`), `Renamed ${f} → ${to}`)} />
              <TypeSelect value={ft} refs onChange={nt => run(setFieldType(doc, selected, f, nt))} label={`field ${f} type`} />
              <button className={styles.mini} aria-label={`Remove field ${f}`} onClick={() => void deleteWithUsages(`${selected}.${f}`, findUsages(doc.project, filesOf(doc), { kind: 'field', type: selected, name: f }), () => removeField(doc, selected, f))}>×</button>
            </div>
          ))}
          <div className={styles.buttons}><button className={styles.btn} data-testid="add-field" onClick={async () => {
            const r = await ask({ title: `Add a field to ${selected}`, message: 'Every entity of this type gets the type’s default value for it.', confirm: 'Add', fields: [{ key: 'name', label: 'field', validate: nameCheck(IDENT, v => t.fields?.[v] !== undefined || !!t.variables?.[v]) }, { key: 'type', label: 'type', options: typeOptions(doc.project) }] })
            if (r) run(addField(doc, selected, r.name, r.type))
          }}>+ Field</button></div>
          <Sect title="Per-entity variables" count={Object.keys(t.variables ?? {}).length} />
          {Object.entries(t.variables ?? {}).map(([v, decl]) => {
            const path = `${d.path}.variables.${v}`
            return (
              <div key={v} className={styles.card} data-testid={`entity-var-${v}`}>
                <VariableForm name={v} decl={decl as VariableDecl} file={d.file} path={path} testId={`ev-${v}`}
                  onDecl={(nd, label, co) => set({ ...t, variables: { ...t.variables, [v]: nd } }, label, co)}
                  onRename={to => run(refactor(doc, renameEntityVariable(doc.project, filesOf(doc), selected, v, to), `Rename ${selected}.${v} → ${to}`), `Renamed ${v} → ${to}`)}
                  changesFor={nd => [{ path: d.file, value: setAt(doc.value(d.file), path, nd) }]} />
                <Usages target={{ kind: 'entityVariable', type: selected, name: v }} title={`uses of <${selected}>.${v}`} />
                <div className={styles.buttons}><button className={styles.danger} onClick={() => void deleteWithUsages(`${selected}.${v}`, findUsages(doc.project, filesOf(doc), { kind: 'entityVariable', type: selected, name: v }), () => removeEntityVariable(doc, selected, v))}>Delete variable</button></div>
              </div>
            )
          })}
          <div className={styles.buttons}><button className={styles.btn} data-testid="add-entity-variable" onClick={async () => {
            const r = await ask({ title: `Add a per-entity variable to ${selected}`, confirm: 'Add', fields: [{ key: 'name', label: 'name', validate: nameCheck(IDENT, v => t.fields?.[v] !== undefined || !!t.variables?.[v]) }, { key: 'type', label: 'type', options: typeOptions(doc.project) }, { key: 'owner', label: 'owner', options: ['dialogue', 'game'] }] })
            if (r) set({ ...t, variables: { ...t.variables, [r.name]: newVariable(doc, r.type, r.owner as 'dialogue' | 'game') } }, `Add ${selected}.${r.name}`)
          }}>+ Per-entity variable</button></div>
          <Sect title="Entities" count={[...doc.project.entities.entries.values()].filter(e => e.decl.type === selected).length} />
          <div className={styles.buttons}>{[...doc.project.entities.entries].filter(([, e]) => e.decl.type === selected).map(([id]) => <button key={id} className={styles.mini} onClick={() => useViewStore.getState().openDoc('entities', id)}>{id}</button>)}</div>
          <Diagnostics list={diags} />
          <Usages target={{ kind: 'entityType', name: selected }} />
          <div className={styles.buttons} style={{ marginTop: 16 }}><button className={styles.danger} onClick={() => void deleteWithUsages(selected, usages, () => removeDecl(doc, 'types', selected))}>Delete type</button></div>
        </>
      ) : <p className={styles.empty}>Pick an entity type, or add one.</p>}
    </DocShell>
  )
}
