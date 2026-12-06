/*
 * components/Docs/TagsDoc.tsx — tag namespaces and their tags: add, rename
 * (every use follows; the dispatch namespace keeps its name), remove (usages
 * first). Usages of each tag are listed under it.
 */

import { findUsages, renameTag, renameTagNamespace } from '@/bdf4'
import { RenameInput } from '@/components/Fields/Fields'
import { addDecl, declared, filesOf, refactor, removeDecl, setDecl } from '@/editor/doc/declEdits'
import { useDoc } from '@/hooks/useProject'
import { ask } from '@/store/dialogStore'
import { useViewStore } from '@/store/viewStore'
import { chooseFile, deleteWithUsages, DocShell, IDENT, nameCheck, Row, run, Sect, styles, Usages } from './common'

export function TagsDoc() {
  const doc = useDoc()
  const selected = useViewStore(s => s.docItem.tags)
  if (!doc) return null
  const items = [...declared(doc, 'tags')].sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, d]) => ({ key: n, label: n, meta: `${(d.decl as string[]).length}` }))
  const d = selected ? declared(doc, 'tags').get(selected) : undefined
  const tags = (d?.decl ?? []) as string[]
  const add = async () => {
    const r = await chooseFile('schema', 'New tag namespace', [{ key: 'name', label: 'namespace', validate: nameCheck(IDENT, v => doc.project.schema.tags.has(v)) }])
    if (r && run(addDecl(doc, r.path, 'tags', r.values.name, []))) useViewStore.getState().selectDocItem('tags', r.values.name)
  }
  return (
    <DocShell kind="tags" title="Tags" sub="written <namespace>:<tag>; dispatch tags are bare" items={items} selected={selected} actions={<button className={styles.primary} onClick={add}>+ Namespace</button>}>
      {d && selected ? (
        <>
          <div className={styles.detailHead}><span className={styles.detailTitle}>{selected}</span><span className={styles.file}>{d.file}</span></div>
          {selected !== 'dispatch' && <Row label="namespace"><RenameInput value={selected} label="namespace" onRename={to => { const ok = run(refactor(doc, renameTagNamespace(doc.project, filesOf(doc), selected, to), `Rename ${selected} → ${to}`), `Renamed ${selected} → ${to}`); if (ok) useViewStore.getState().selectDocItem('tags', to); return ok }} /></Row>}
          <Sect title="Tags" count={tags.length} />
          {tags.map((t, i) => (
            <div key={t} className={styles.card}>
              <div className={styles.listRow}>
                <RenameInput value={t} label={`tag ${t}`} testId={`tag-${i}`} onRename={to => run(refactor(doc, renameTag(doc.project, filesOf(doc), selected, t, to), `Rename ${selected}:${t} → ${to}`), `Renamed ${t} → ${to}`)} />
                <button className={styles.mini} aria-label={`Remove ${t}`} onClick={() => void deleteWithUsages(selected === 'dispatch' ? t : `${selected}:${t}`, findUsages(doc.project, filesOf(doc), { kind: 'tag', namespace: selected, name: t }), () => setDecl(doc, 'tags', selected, tags.filter(x => x !== t), `Remove tag ${t}`))}>×</button>
              </div>
              <Usages target={{ kind: 'tag', namespace: selected, name: t }} title={`uses of ${selected === 'dispatch' ? t : `${selected}:${t}`}`} />
            </div>
          ))}
          <div className={styles.buttons}>
            <button className={styles.btn} onClick={async () => { const r = await ask({ title: `Add a tag to ${selected}`, confirm: 'Add', fields: [{ key: 'name', label: 'tag', validate: nameCheck(IDENT, v => tags.includes(v)) }] }); if (r) run(setDecl(doc, 'tags', selected, [...tags, r.name], `Add tag ${r.name}`)) }}>+ Tag</button>
            {selected !== 'dispatch' && <button className={styles.danger} onClick={() => void deleteWithUsages(`namespace ${selected}`, tags.flatMap(t => findUsages(doc.project, filesOf(doc), { kind: 'tag', namespace: selected, name: t })), () => removeDecl(doc, 'tags', selected))}>Delete namespace</button>}
          </div>
        </>
      ) : <p className={styles.empty}>Pick a namespace.</p>}
    </DocShell>
  )
}
