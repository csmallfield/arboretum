/*
 * components/Docs/CallablesDoc.tsx — functions (implemented by the game:
 * args, return type, the mock Playtest uses) and commands (args, blocking,
 * doc). Renames and argument-list changes are refactorings: every call site
 * or cmd action follows; where a change is not mechanical (a new argument)
 * the report lists the places to finish by hand.
 */

import {
  globalScope, parseTypeName, renameCommand, renameFunction, setCommandArgs, setFunctionArgs,
  type ArgDecl, type CommandDecl, type FunctionDecl,
} from '@/bdf4'
import { RenameInput, TextInput, Toggle } from '@/components/Fields/Fields'
import { addDecl, declared, filesOf, refactor, removeDecl, setDecl } from '@/editor/doc/declEdits'
import { useDiagnosticIndex, useDoc } from '@/hooks/useProject'
import { useViewStore } from '@/store/viewStore'
import { ArgsEditor, DocExprField } from './ArgsEditor'
import { chooseFile, deleteWithUsages, Diagnostics, DocShell, IDENT, nameCheck, Row, run, Sect, severityUnder, styles, TypeSelect, typeOptions, Usages, useDiagnosticsUnder, useUsages } from './common'

export function CallablesDoc({ kind }: { kind: 'functions' | 'commands' }) {
  const doc = useDoc()
  const diag = useDiagnosticIndex()
  const selected = useViewStore(s => s.docItem[kind])
  const fn = kind === 'functions'
  const usages = useUsages(selected ? { kind: fn ? 'function' : 'command', name: selected } : null)
  const d = doc && selected ? declared(doc, kind).get(selected) : undefined
  const diags = useDiagnosticsUnder(d?.file, d?.path ?? '')
  if (!doc) return null
  const items = [...declared(doc, kind)].sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, x]) => ({
    key: n, label: n,
    meta: fn ? `→ ${(x.decl as FunctionDecl).returns}` : (x.decl as CommandDecl).blocking ? 'blocking' : '',
    severity: severityUnder(diag?.index.byFile.get(x.file), x.path),
  }))
  const add = async () => {
    const r = await chooseFile('schema', fn ? 'New function' : 'New command', [
      { key: 'name', label: 'name', validate: nameCheck(IDENT, v => doc.project.schema[kind].has(v) || doc.project.schema.rules.has(v)) },
      ...(fn ? [{ key: 'returns', label: 'returns', options: typeOptions(doc.project) }] : []),
    ])
    if (!r) return
    const decl: FunctionDecl | CommandDecl = fn ? { returns: r.values.returns } : {}
    if (run(addDecl(doc, r.path, kind, r.values.name, decl))) useViewStore.getState().selectDocItem(kind, r.values.name)
  }
  const what = fn ? 'function' : 'command'
  const set = (next: unknown, label: string, co?: string) => run(setDecl(doc, kind, selected!, next, label, co))
  return (
    <DocShell kind={kind} title={fn ? 'Functions' : 'Commands'} sub={fn ? 'implemented by the game, free of side effects' : "the format's hooks into the engine"} items={items} selected={selected}
      actions={<button className={styles.primary} onClick={add} data-testid={`add-${what}`}>+ {fn ? 'Function' : 'Command'}</button>}>
      {d && selected ? (
        <>
          <div className={styles.detailHead}><span className={styles.detailTitle}>{selected}</span><span className={styles.file}>{d.file}</span></div>
          <Row label="name"><RenameInput value={selected} label={`${what} name`} testId={`${what}-name`} onRename={to => {
            const ok = run(refactor(doc, (fn ? renameFunction : renameCommand)(doc.project, filesOf(doc), selected, to), `Rename ${selected} → ${to}`), `Renamed ${selected} → ${to}`)
            if (ok) useViewStore.getState().selectDocItem(kind, to)
            return ok
          }} /></Row>
          <Sect title={fn ? 'Arguments (positional)' : 'Arguments (in delivery order)'} />
          <ArgsEditor what="arg" testId={`${what}-args`} args={(d.decl as { args?: ArgDecl[] }).args ?? []}
            onApply={(args, mapping) => run(refactor(doc, (fn ? setFunctionArgs : setCommandArgs)(doc.project, filesOf(doc), selected, args, mapping), `Arguments of ${selected}`), `Arguments of ${selected} changed`)} />
          {fn ? (() => {
            const f = d.decl as FunctionDecl
            const ty = parseTypeName(f.returns, doc.project.schema)
            return (
              <>
                <Row label="returns"><TypeSelect value={f.returns} onChange={t => set({ ...f, returns: t }, `${selected} returns ${t}`)} testId="function-returns" /></Row>
                <Row label="mock" hint="a constant expression Playtest returns when no scenario mocks the call">
                  <DocExprField value={f.mock ?? ''} optional scope={globalScope(doc.project)} expected={ty ? { k: 'type', ty } : { k: 'any' }} placeholder="the type's zero value" testId="function-mock"
                    onCommit={src => set({ ...f, mock: src.trim() ? src : undefined }, `Edit ${selected} mock`, `${d.path}.mock`)} />
                </Row>
                <Row label="doc"><TextInput value={f.doc} onCommit={v => set({ ...f, doc: v || undefined }, `Edit ${selected} doc`, `${d.path}.doc`)} label="doc" /></Row>
              </>
            )
          })() : (() => {
            const c = d.decl as CommandDecl
            return (
              <>
                <Row label="blocking" hint="whether dialogue waits for it by default (wait: false opts out)"><Toggle checked={!!c.blocking} label={c.blocking ? 'dialogue waits for it' : 'dialogue goes on'} onChange={v => set({ ...c, blocking: v || undefined }, `${selected} ${v ? 'blocks' : 'does not block'}`)} testId="command-blocking" /></Row>
                <Row label="doc"><TextInput value={c.doc} onCommit={v => set({ ...c, doc: v || undefined }, `Edit ${selected} doc`, `${d.path}.doc`)} label="doc" testId="command-doc" /></Row>
              </>
            )
          })()}
          <Diagnostics list={diags} />
          <Usages target={{ kind: fn ? 'function' : 'command', name: selected }} />
          <div className={styles.buttons} style={{ marginTop: 16 }}><button className={styles.danger} onClick={() => void deleteWithUsages(selected, usages, () => removeDecl(doc, kind, selected))}>Delete {what}</button></div>
        </>
      ) : <p className={styles.empty}>Pick a {what}, or add one.</p>}
    </DocShell>
  )
}
