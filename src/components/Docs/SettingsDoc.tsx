/*
 * components/Docs/SettingsDoc.tsx — project.json (name, source locale,
 * locales, note) and the declaration files: new, rename, delete for schema,
 * entities and rules files (a file's declarations keep their names; a
 * delete says what it held first).
 */

import { isIdent, type ProjectFile } from '@/bdf4'
import { TextInput } from '@/components/Fields/Fields'
import { declarationsIn, declFileName, deleteFile, newFile, renameFile, setProjectFile, type DeclFileKind } from '@/editor/doc/declEdits'
import { useDoc } from '@/hooks/useProject'
import { ask, confirmDialog } from '@/store/dialogStore'
import { Diagnostics, Row, run, Sect, styles, useDiagnosticsUnder } from './common'

const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/
const FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]*(\/[A-Za-z0-9_][A-Za-z0-9_-]*)*$/

export function SettingsDoc() {
  const doc = useDoc()
  const diags = useDiagnosticsUnder('project.json', '')
  if (!doc) return null
  const p = doc.value<ProjectFile>('project.json')
  const set = (next: ProjectFile, label: string, co?: string) => run(setProjectFile(doc, next, label, co))
  const files = (kind: DeclFileKind) => doc.paths().filter(x => x.startsWith(`${kind}/`) && x.endsWith(`.${kind}.json`))
  return (
    <div className={styles.doc} data-testid="doc-project">
      <div className={styles.head}><span className={styles.title}>Project settings</span><span className={styles.sub}>project.json and the declaration files</span></div>
      <div className={styles.detail}>
        {p ? (
          <>
            <Row label="name"><TextInput value={p.name} onCommit={v => set({ ...p, name: v }, 'Rename the project', 'project:name')} testId="project-name" label="project name" /></Row>
            <Row label="source locale" hint="the language the lines are written in"><TextInput value={p.source_locale} mono validate={v => (LOCALE.test(v) ? null : 'a locale code like en or pt-BR')} onCommit={v => set({ ...p, source_locale: v }, 'Change the source locale', 'project:source')} testId="project-source-locale" label="source locale" /></Row>
            <Row label="locales" hint="the translations, comma separated (each gets locales/<locale>/…strings.json)">
              <TextInput value={(p.locales ?? []).join(', ')} mono placeholder="none: de, fr" testId="project-locales" label="locales"
                validate={v => (v.split(',').map(s => s.trim()).filter(Boolean).every(s => LOCALE.test(s)) ? null : 'locale codes like de, fr, pt-BR')}
                onCommit={v => { const l = v.split(',').map(s => s.trim()).filter(Boolean); set({ ...p, locales: l.length ? l : undefined }, 'Change the locales', 'project:locales') }} />
            </Row>
            <Row label="note"><TextInput value={p.note} onCommit={v => set({ ...p, note: v || undefined }, 'Edit the project note', 'project:note')} label="note" /></Row>
            <Diagnostics list={diags} />
          </>
        ) : <p className={styles.hint}>This project has no readable project.json.</p>}
        {(['schema', 'entities', 'rules'] as const).map(kind => (
          <div key={kind}>
            <Sect title={`${kind} files`} count={files(kind).length} />
            {files(kind).map(path => (
              <div key={path} className={styles.listRow} data-testid={`file-${path}`}>
                <span className={styles.file}>{path} <span className={styles.hint}>({declarationsIn(doc, path)} declarations)</span></span>
                <button className={styles.mini} onClick={async () => {
                  const r = await ask({ title: `Rename ${path}`, confirm: 'Rename', fields: [{ key: 'name', label: 'name', value: declFileName(kind, path), validate: v => (FILE_NAME.test(v) ? null : 'letters, digits, _ and -, folders joined by /') }] })
                  if (r) run(renameFile(doc, path, r.name))
                }}>rename</button>
                <button className={styles.mini} onClick={async () => {
                  const n = declarationsIn(doc, path)
                  if (await confirmDialog({ title: `Delete ${path}?`, danger: true, confirm: 'Delete', message: n ? `It declares ${n} thing${n === 1 ? '' : 's'}; every use of them will be reported as a problem.` : 'It declares nothing.' })) run(deleteFile(doc, path), `Deleted ${path}`)
                }}>delete</button>
              </div>
            ))}
            <button className={styles.btn} data-testid={`new-${kind}-file`} onClick={async () => {
              const r = await ask({ title: `New ${kind} file`, confirm: 'Create', fields: [{ key: 'name', label: 'name', validate: v => (FILE_NAME.test(v) && v.split('/').every(s => isIdent(s.replace(/-/g, '_')) || /^\d/.test(s)) ? null : 'letters, digits, _ and -') }] })
              if (r) run(newFile(doc, kind, r.name), `Created ${kind}/${r.name}.${kind}.json`)
            }}>+ New {kind} file</button>
          </div>
        ))}
      </div>
    </div>
  )
}
