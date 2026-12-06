/*
 * components/Docs/EnumsDoc.tsx — enums: rename (every Enum.member and type
 * name follows), ordered, doc, and members — add, rename (every use,
 * select key and stored value follows), reorder (an ordered enum warns
 * first: its order is what < and > compare), remove (usages first).
 */

import { findUsages, renameEnum, renameEnumMember, reorderEnumMembers, type EnumDecl } from '@/bdf4'
import { RenameInput, TextInput, Toggle } from '@/components/Fields/Fields'
import { addDecl, declared, filesOf, refactor, removeDecl, setDecl } from '@/editor/doc/declEdits'
import { useDiagnosticIndex, useDoc } from '@/hooks/useProject'
import { ask, confirmDialog } from '@/store/dialogStore'
import { useViewStore } from '@/store/viewStore'
import { chooseFile, deleteWithUsages, Diagnostics, DocShell, IDENT, nameCheck, Row, run, Sect, severityUnder, styles, Usages, useDiagnosticsUnder, useUsages } from './common'

export function EnumsDoc() {
  const doc = useDoc()
  const diag = useDiagnosticIndex()
  const selected = useViewStore(s => s.docItem.enums)
  const usages = useUsages(selected ? { kind: 'enum', name: selected } : null)
  const d = doc && selected ? declared(doc, 'enums').get(selected) : undefined
  const diags = useDiagnosticsUnder(d?.file, d?.path ?? '')
  if (!doc) return null
  const items = [...declared(doc, 'enums')].sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, x]) => {
    const e = x.decl as EnumDecl
    return { key: n, label: n, meta: `${e.members.length}${e.ordered ? ' · ordered' : ''}`, severity: severityUnder(diag?.index.byFile.get(x.file), x.path) }
  })
  const add = async () => {
    const r = await chooseFile('schema', 'New enum', [{ key: 'name', label: 'name', validate: nameCheck(IDENT, v => doc.project.schema.enums.has(v)) }, { key: 'members', label: 'members (comma separated)', value: 'first, second' }])
    if (!r) return
    const members = r.values.members.split(',').map(s => s.trim()).filter(Boolean)
    if (run(addDecl(doc, r.path, 'enums', r.values.name, { members: members.length ? members : ['first'] }))) useViewStore.getState().selectDocItem('enums', r.values.name)
  }
  const e = d?.decl as EnumDecl | undefined
  const set = (next: EnumDecl, label: string, co?: string) => run(setDecl(doc, 'enums', selected!, next, label, co))
  const move = async (i: number, delta: number) => {
    if (!e || !selected) return
    const m = [...e.members]
    const j = i + delta
    if (j < 0 || j >= m.length) return
    ;[m[i], m[j]] = [m[j], m[i]]
    if (e.ordered && !(await confirmDialog({ title: `Reorder ${selected}?`, message: `${selected} is ordered: its order is meaning. Every < and > comparison of its members will compare by the new order.`, confirm: 'Reorder' }))) return
    run(refactor(doc, reorderEnumMembers(doc.project, filesOf(doc), selected, m), `Reorder ${selected}`))
  }
  return (
    <DocShell kind="enums" title="Enums" items={items} selected={selected} actions={<button className={styles.primary} onClick={add} data-testid="add-enum">+ Enum</button>}>
      {e && d && selected ? (
        <>
          <div className={styles.detailHead}><span className={styles.detailTitle}>{selected}</span><span className={styles.file}>{d.file}</span></div>
          <Row label="name"><RenameInput value={selected} label="enum name" testId="enum-name" onRename={to => { const ok = run(refactor(doc, renameEnum(doc.project, filesOf(doc), selected, to), `Rename ${selected} → ${to}`), `Renamed ${selected} → ${to}`); if (ok) useViewStore.getState().selectDocItem('enums', to); return ok }} /></Row>
          <Row label="ordered" hint="only an ordered enum may be compared with < and >"><Toggle checked={!!e.ordered} label={e.ordered ? 'ordered: < and > compare by member order' : 'unordered'} onChange={v => set({ ...e, ordered: v || undefined }, `${v ? 'Order' : 'Unorder'} ${selected}`)} testId="enum-ordered" /></Row>
          <Row label="doc"><TextInput value={e.doc} onCommit={v => set({ ...e, doc: v || undefined }, `Edit ${selected} doc`, `${d.path}.doc`)} label="doc" /></Row>
          <Sect title="Members" count={e.members.length} />
          {e.members.map((m, i) => (
            <div key={m} className={styles.listRow} data-testid={`member-${m}`}>
              <RenameInput value={m} label={`member ${m}`} testId={`member-${i}-name`} onRename={to => run(refactor(doc, renameEnumMember(doc.project, filesOf(doc), selected, m, to), `Rename ${selected}.${m} → ${to}`), `Renamed ${selected}.${m} → ${to}`)} />
              <button className={styles.mini} disabled={i === 0} onClick={() => void move(i, -1)} aria-label={`Move ${m} up`}>↑</button>
              <button className={styles.mini} disabled={i === e.members.length - 1} onClick={() => void move(i, 1)} aria-label={`Move ${m} down`}>↓</button>
              <button className={styles.mini} disabled={e.members.length < 2} aria-label={`Remove ${m}`} onClick={() => void deleteWithUsages(`${selected}.${m}`, findUsages(doc.project, filesOf(doc), { kind: 'enumMember', enum: selected, member: m }), () => setDecl(doc, 'enums', selected, { ...e, members: e.members.filter(x => x !== m) }, `Remove ${selected}.${m}`))}>×</button>
            </div>
          ))}
          <div className={styles.buttons}><button className={styles.btn} data-testid="add-member" onClick={async () => {
            const r = await ask({ title: `Add a member to ${selected}`, confirm: 'Add', fields: [{ key: 'name', label: 'member', validate: nameCheck(IDENT, v => e.members.includes(v)) }] })
            if (r) set({ ...e, members: [...e.members, r.name] }, `Add ${selected}.${r.name}`)
          }}>+ Member</button></div>
          <Diagnostics list={diags} />
          <Usages target={{ kind: 'enum', name: selected }} />
          <div className={styles.buttons} style={{ marginTop: 16 }}><button className={styles.danger} onClick={() => void deleteWithUsages(selected, usages, () => removeDecl(doc, 'enums', selected))}>Delete enum</button></div>
        </>
      ) : <p className={styles.empty}>Pick an enum, or add one.</p>}
    </DocShell>
  )
}
