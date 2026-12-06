/*
 * components/Docs/VariablesDoc.tsx — the project's global variables, grouped
 * by dotted prefix as in the tree: add one (into a file chosen explicitly),
 * bulk add (paste a list of names, one per line, optionally `name: type`),
 * edit (VariableForm), rename (rewrites every use), delete (usages first).
 */

import { renameVariable, setAt, type VariableDecl } from '@/bdf4'
import { addDecl, addVariables, declared, filesOf, newVariable, refactor, removeDecl, setDecl } from '@/editor/doc/declEdits'
import { useDoc, useDiagnosticIndex } from '@/hooks/useProject'
import { ask } from '@/store/dialogStore'
import { toast } from '@/store/toastStore'
import { useViewStore } from '@/store/viewStore'
import { chooseFile, deleteWithUsages, DocShell, DOTTED, nameCheck, run, severityUnder, styles, typeOptions, Usages, useUsages } from './common'
import { VariableForm } from './VariableForm'

export function VariablesDoc() {
  const doc = useDoc()
  const diag = useDiagnosticIndex()
  const selected = useViewStore(s => s.docItem.variables)
  const vars = doc ? [...declared(doc, 'variables')].sort(([a], [b]) => (a < b ? -1 : 1)) : []
  const usages = useUsages(selected ? { kind: 'variable', name: selected } : null)
  if (!doc) return null
  const items = vars.map(([name, d]) => {
    const v = d.decl as VariableDecl
    return { key: name, label: name, group: name.includes('.') ? name.slice(0, name.indexOf('.')) : '(top level)', meta: `${v.type}${v.owner === 'game' ? ' · game' : v.scope === 'run' ? ' · run' : ''}`, severity: severityUnder(diag?.index.byFile.get(d.file), d.path) }
  })
  const add = async () => {
    const r = await chooseFile('schema', 'New variable', [
      { key: 'name', label: 'name (dotted: quest.stage)', validate: nameCheck(DOTTED, v => doc.project.schema.variables.has(v)) },
      { key: 'type', label: 'type', options: typeOptions(doc.project) },
      { key: 'owner', label: 'owner', options: ['dialogue', 'game'] },
    ])
    if (!r) return
    if (run(addDecl(doc, r.path, 'variables', r.values.name, newVariable(doc, r.values.type, r.values.owner as 'dialogue' | 'game')))) useViewStore.getState().selectDocItem('variables', r.values.name)
  }
  const bulk = async () => {
    const files = doc.paths().filter(p => p.startsWith('schema/'))
    const r = await ask({
      title: 'Add variables', message: 'Paste names separated by commas, each optionally with a type: "quest.stage: Stage". Names without a type get the type below.', confirm: 'Add all', testId: 'bulk-dialog',
      fields: [{ key: 'names', label: 'names', placeholder: 'flag.met_bryn, flag.met_dov' }, { key: 'type', label: 'type', options: typeOptions(doc.project) }, { key: 'file', label: 'in file', options: files }],
    })
    if (!r) return
    const res = addVariables(doc, r.file, r.names.split(/[,;\n]/).map(x => x.trim()).filter(Boolean).join('\n'), r.type)
    if (res.added.length) toast.action(`Added ${res.added.length} variable${res.added.length === 1 ? '' : 's'}`, { label: 'Undo', run: () => doc.undo() }, res.skipped.length ? res.skipped : undefined)
    else toast.warning('Nothing added', res.skipped)
  }
  const d = selected ? declared(doc, 'variables').get(selected) : undefined
  return (
    <DocShell kind="variables" title="Variables" sub={`${vars.length} declared`} items={items} selected={selected}
      actions={<><button className={styles.btn} onClick={bulk} data-testid="bulk-add">Bulk add…</button><button className={styles.primary} onClick={add} data-testid="add-variable">+ Variable</button></>}>
      {d && selected ? (
        <>
          <div className={styles.detailHead}><span className={styles.detailTitle}>{selected}</span><span className={styles.file}>{d.file}</span></div>
          <VariableForm key={selected} name={selected} decl={d.decl as VariableDecl} file={d.file} path={d.path}
            onDecl={(v, label, co) => run(setDecl(doc, 'variables', selected, v, label, co))}
            onRename={to => { const ok = run(refactor(doc, renameVariable(doc.project, filesOf(doc), selected, to), `Rename ${selected} → ${to}`), `Renamed ${selected} → ${to}`); if (ok) useViewStore.getState().selectDocItem('variables', to); return ok }}
            changesFor={v => [{ path: d.file, value: setAt(doc.value(d.file), d.path, v) }]} />
          <Usages target={{ kind: 'variable', name: selected }} />
          <div className={styles.buttons} style={{ marginTop: 16 }}>
            <button className={styles.danger} onClick={() => void deleteWithUsages(selected, usages, () => removeDecl(doc, 'variables', selected))} data-testid="delete-variable">Delete variable</button>
          </div>
        </>
      ) : <p className={styles.empty}>Pick a variable, or add one.</p>}
    </DocShell>
  )
}
