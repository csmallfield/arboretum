/*
 * components/Docs/EntitiesDoc.tsx — the project's entities, per type: a
 * table for fast entry (rows = entities; columns = the player flag, every
 * field of the type, every dialogue-owned per-entity variable's override)
 * and the single-entity form (id — a rename rewrites every use —, type,
 * fields, overrides, note, used by). An override equal to the declared
 * default is not stored; the player flag moves in one action.
 */

import { useState } from 'react'
import { findUsages, renameEntity, type EntityDecl, type EntityTypeDecl, type JsonScalar } from '@/bdf4'
import { RenameInput, ScalarInput, TextInput } from '@/components/Fields/Fields'
import { addEntity, filesOf, refactor, removeEntity, setEntity, setPlayer } from '@/editor/doc/declEdits'
import { useDiagnosticIndex, useDoc } from '@/hooks/useProject'
import { useViewStore } from '@/store/viewStore'
import { chooseFile, deleteWithUsages, Diagnostics, DocShell, IDENT, nameCheck, Row, run, Sect, severityUnder, styles, Usages, useDiagnosticsUnder } from './common'

const overridable = (t: EntityTypeDecl | undefined) => Object.entries(t?.variables ?? {}).filter(([, v]) => (v.owner ?? 'dialogue') === 'dialogue')

/** The entity with an override set to `v` (removed when it equals the declared default). */
function withOverride(e: EntityDecl, name: string, v: JsonScalar, def: JsonScalar | undefined): EntityDecl {
  const vars = { ...e.variables }
  if (v === def) delete vars[name]
  else vars[name] = v
  const { variables: _old, ...rest } = e
  return Object.keys(vars).length ? { ...rest, variables: vars } : rest
}


export function EntitiesDoc() {
  const doc = useDoc()
  const diag = useDiagnosticIndex()
  const selected = useViewStore(s => s.docItem.entities)
  const [mode, setMode] = useState<'table' | 'form'>('table')
  const types = doc ? [...doc.project.schema.types.keys()].sort() : []
  const selType = selected ? doc?.project.entities.entries.get(selected)?.decl.type : undefined
  const [typeTab, setTypeTab] = useState<string | undefined>(undefined)
  const type = typeTab ?? selType ?? types[0]
  if (!doc) return null
  const entries = [...doc.project.entities.entries].sort(([a], [b]) => (a < b ? -1 : 1))
  const items = entries.map(([id, d]) => ({ key: id, label: id, group: d.decl.type, meta: `${typeof d.decl.fields?.name === 'string' ? d.decl.fields.name : ''}${d.decl.player ? ' · pc' : ''}`, severity: severityUnder(diag?.index.byFile.get(d.file), d.path) }))
    .sort((a, b) => (a.group < b.group ? -1 : a.group > b.group ? 1 : 0))
  const add = async () => {
    const r = await chooseFile('entities', 'New entity', [
      { key: 'id', label: 'id (used in expressions: marta.rep)', validate: nameCheck(IDENT, v => doc.project.entities.entries.has(v)) },
      { key: 'type', label: 'type', options: types, value: type },
    ])
    if (r && run(addEntity(doc, r.path, r.values.id, r.values.type))) { useViewStore.getState().selectDocItem('entities', r.values.id); setTypeTab(r.values.type) }
  }
  const doRename = (id: string, to: string) => {
    const ok = run(refactor(doc, renameEntity(doc.project, filesOf(doc), id, to), `Rename ${id} → ${to}`), `Renamed ${id} → ${to}`)
    if (ok && selected === id) useViewStore.getState().selectDocItem('entities', to)
    return ok
  }
  const typeDecl = type ? doc.project.schema.types.get(type)?.decl : undefined
  const rows = entries.filter(([, d]) => d.decl.type === type)
  return (
    <DocShell kind="entities" title="Entities" sub={`${entries.length} authored`} items={items} selected={selected}
      onSelect={k => { useViewStore.getState().selectDocItem('entities', k); setTypeTab(undefined); setMode('form') }}
      actions={<>
        <button className={styles.btn} aria-pressed={mode === 'table'} onClick={() => setMode('table')} data-testid="entities-table-mode">Table</button>
        <button className={styles.btn} aria-pressed={mode === 'form'} onClick={() => setMode('form')} disabled={!selected} data-testid="entities-form-mode">Form</button>
        <button className={styles.primary} onClick={add} data-testid="add-entity">+ Entity</button>
      </>}>
      {mode === 'table' ? (
        <>
          <div className={styles.buttons}>{types.map(t => <button key={t} className={t === type ? styles.primary : styles.btn} onClick={() => setTypeTab(t)} data-testid={`type-tab-${t}`}>{t}</button>)}</div>
          {typeDecl && (
            <div className={styles.tableWrap}>
              <table className={styles.table} data-testid="entity-table">
                <thead><tr>
                  <th>id</th><th>player</th>
                  {Object.entries(typeDecl.fields ?? {}).map(([f, ft]) => <th key={f}>{f}<span className={styles.thSub}>field · {ft}</span></th>)}
                  {overridable(typeDecl).map(([v, vd]) => <th key={v}>{v}<span className={styles.thSub}>variable · default {JSON.stringify(vd.default ?? null)}</span></th>)}
                  <th />
                </tr></thead>
                <tbody>{rows.map(([id, d]) => (
                  <tr key={id} data-testid={`entity-row-${id}`}>
                    <td><RenameInput value={id} label={`id of ${id}`} onRename={to => doRename(id, to)} /></td>
                    <td><input type="radio" name="player" checked={!!d.decl.player} onChange={() => run(setPlayer(doc, id))} aria-label={`${id} is the player`} /></td>
                    {Object.entries(typeDecl.fields ?? {}).map(([f, ft]) => (
                      <td key={f}><ScalarInput type={ft} value={d.decl.fields?.[f]} entities={doc.project.entities} enums={doc.project.schema.enums} label={`${id} ${f}`} testId={`cell-${id}-${f}`}
                        onCommit={v => run(setEntity(doc, id, { ...d.decl, fields: { ...d.decl.fields, [f]: v } }, `Edit ${id}.${f}`, `entity:${id}:${f}`))} /></td>
                    ))}
                    {overridable(typeDecl).map(([v, vd]) => (
                      <td key={v} title={d.decl.variables?.[v] === undefined ? 'the declared default (not stored)' : 'overridden for this entity'} style={{ opacity: d.decl.variables?.[v] === undefined ? 0.6 : 1 }}>
                        <ScalarInput type={vd.type} value={d.decl.variables?.[v] ?? vd.default} entities={doc.project.entities} enums={doc.project.schema.enums} label={`${id} ${v}`} testId={`cell-${id}-${v}`}
                          onCommit={x => run(setEntity(doc, id, withOverride(d.decl, v, x, vd.default), `Edit ${id}.${v}`, `entity:${id}:${v}`))} />
                      </td>
                    ))}
                    <td><button className={styles.mini} onClick={() => { useViewStore.getState().selectDocItem('entities', id); setMode('form') }}>form</button></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </>
      ) : selected ? <EntityForm id={selected} onRename={to => doRename(selected, to)} /> : <p className={styles.empty}>Pick an entity.</p>}
    </DocShell>
  )
}

function EntityForm({ id, onRename }: { id: string; onRename: (to: string) => boolean }) {
  const doc = useDoc()
  const d = doc?.project.entities.entries.get(id)
  const diags = useDiagnosticsUnder(d?.file, d?.path ?? '')
  if (!doc || !d) return <p className={styles.empty}>No entity {id}.</p>
  const e = d.decl
  const t = doc.project.schema.types.get(e.type)?.decl
  const set = (next: EntityDecl, label: string, co?: string) => run(setEntity(doc, id, next, label, co))
  return (
    <div data-testid="entity-form">
      <div className={styles.detailHead}><span className={styles.detailTitle}>{id}</span><span className={styles.file}>{d.file}</span></div>
      <Row label="id"><RenameInput value={id} label="entity id" testId="entity-id" onRename={onRename} /></Row>
      <Row label="type">
        <select className={styles.select} value={e.type} aria-label="type" onKeyDown={x => x.stopPropagation()} onChange={x => {
          const nt = doc.project.schema.types.get(x.target.value)?.decl
          const fields: Record<string, JsonScalar> = {}
          for (const [f, ft] of Object.entries(nt?.fields ?? {})) fields[f] = t?.fields?.[f] === ft && e.fields?.[f] !== undefined ? e.fields[f] : ft === 'string' ? '' : ft === 'bool' ? false : ft === 'int' || ft === 'float' ? 0 : ''
          const { variables: _v, ...rest } = e
          set({ ...rest, type: x.target.value, fields }, `${id} is a ${x.target.value}`)
        }}>{[...doc.project.schema.types.keys()].sort().map(k => <option key={k}>{k}</option>)}</select>
      </Row>
      <Row label="player"><label className={styles.hint}><input type="radio" checked={!!e.player} onChange={() => run(setPlayer(doc, id))} data-testid="entity-player" /> {e.player ? 'this entity is the player (pc)' : 'make this the player'}</label></Row>
      <Sect title="Fields" />
      {Object.entries(t?.fields ?? {}).map(([f, ft]) => (
        <Row key={f} label={f} hint={ft}><ScalarInput type={ft} value={e.fields?.[f]} entities={doc.project.entities} enums={doc.project.schema.enums} label={f} testId={`entity-field-${f}`}
          onCommit={v => set({ ...e, fields: { ...e.fields, [f]: v } }, `Edit ${id}.${f}`, `entity:${id}:${f}`)} /></Row>
      ))}
      {overridable(t).length > 0 && <Sect title="Variables (overrides of the type's defaults)" />}
      {overridable(t).map(([v, vd]) => (
        <Row key={v} label={v} hint={`${vd.type}, default ${JSON.stringify(vd.default ?? null)}`}>
          <div className={styles.listRow}>
            <ScalarInput type={vd.type} value={e.variables?.[v] ?? vd.default} entities={doc.project.entities} enums={doc.project.schema.enums} label={v} testId={`entity-var-${v}`}
              onCommit={x => set(withOverride(e, v, x, vd.default), `Edit ${id}.${v}`, `entity:${id}:${v}`)} />
            <span className={styles.hint}>{e.variables?.[v] === undefined ? 'default' : <button className={styles.mini} onClick={() => set(withOverride(e, v, vd.default as JsonScalar, vd.default), `Reset ${id}.${v}`)}>reset to default</button>}</span>
          </div>
        </Row>
      ))}
      <Row label="note"><TextInput value={e.note} onCommit={v => set({ ...e, note: v || undefined }, `Edit ${id} note`, `entity:${id}:note`)} label="note" /></Row>
      <Diagnostics list={diags} />
      <Usages target={{ kind: 'entity', id }} />
      <div className={styles.buttons} style={{ marginTop: 16 }}>
        <button className={styles.danger} disabled={!!e.player} title={e.player ? 'make another entity the player first' : undefined} onClick={() => void deleteWithUsages(id, findUsages(doc.project, filesOf(doc), { kind: 'entity', id }), () => removeEntity(doc, id))}>Delete entity</button>
      </div>
    </div>
  )
}
