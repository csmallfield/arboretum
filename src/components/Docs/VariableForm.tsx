/*
 * components/Docs/VariableForm.tsx — one variable declaration, global or
 * per-entity (the same form for both): name (a rename refactoring), type,
 * owner with the members valid for it (scope and default for dialogue-owned,
 * access and mock for game-owned), doc. A type change is previewed first:
 * the change is tried on the workspace (ProjectDoc.trial) and the problems
 * it would add are listed before Apply. Every field commits when editing
 * pauses (hooks/useDraft): typing a default re-checks nothing until then.
 */

import { useState } from 'react'
import type { Diagnostic, JsonScalar, VariableDecl } from '@/bdf4'
import { Choice, RenameInput, ScalarInput, TextInput } from '@/components/Fields/Fields'
import { withOwner, withType } from '@/editor/doc/declEdits'
import type { FileChange } from '@/editor/doc/ProjectDoc'
import { useDoc } from '@/hooks/useProject'
import { settleChecks } from '@/store/projectStore'
import { Diagnostics, Row, styles, TypeSelect, useDiagnosticsUnder } from './common'

const key = (d: Diagnostic) => `${d.code}|${d.file}|${d.path ?? ''}|${d.message}`

export function VariableForm({ name, decl, file, path, onDecl, onRename, changesFor, testId = 'var' }: {
  name: string; decl: VariableDecl; file: string; path: string
  onDecl: (d: VariableDecl, label: string, coalesce?: string) => void
  onRename: (to: string) => boolean
  /** the file changes that would give the variable this declaration (for the type-change preview) */
  changesFor: (d: VariableDecl) => FileChange[]
  testId?: string
}) {
  const doc = useDoc()
  const [pending, setPending] = useState<{ decl: VariableDecl; added: Diagnostic[] } | null>(null)
  const diags = useDiagnosticsUnder(file, path)
  if (!doc) return null
  const game = decl.owner === 'game'
  const value = (m: 'default' | 'mock') => (
    <ScalarInput type={decl.type} value={decl[m]} entities={doc.project.entities} enums={doc.project.schema.enums} testId={`${testId}-${m}`} label={m}
      onCommit={(v: JsonScalar) => onDecl({ ...decl, [m]: v }, `Edit ${name} ${m}`, `${path}.${m}`)} />
  )
  const tryType = (t: string) => {
    if (t === decl.type) return
    const next = withType(doc, decl, t)
    settleChecks()
    const before = new Set(doc.diagnostics.map(key))
    const added = doc.trial(changesFor(next)).filter(d => !before.has(key(d)) && d.severity !== 'info')
    if (!added.length) { onDecl(next, `Change ${name} to ${t}`); return }
    setPending({ decl: next, added })
  }
  return (
    <>
      <Row label="name"><RenameInput value={name} onRename={onRename} label="variable name" testId={`${testId}-name`} /></Row>
      <Row label="type"><TypeSelect key={pending ? 'previewing' : 'type'} value={decl.type} onChange={tryType} testId={`${testId}-type`} /></Row>
      {pending && (
        <div className={styles.preview} data-testid="type-preview">
          <strong>Changing {name} to {pending.decl.type} would add {pending.added.length} problem{pending.added.length === 1 ? '' : 's'}:</strong>
          <Diagnostics list={pending.added.slice(0, 30)} />
          <div className={styles.buttons}>
            <button className={styles.primary} onClick={() => { onDecl(pending.decl, `Change ${name} to ${pending.decl.type}`); setPending(null) }} data-testid="type-apply">Apply anyway</button>
            <button className={styles.btn} onClick={() => setPending(null)}>Cancel</button>
          </div>
        </div>
      )}
      <Row label="owner" hint="dialogue: BDF stores it (saved with the game); game: the engine stores it and BDF asks for it">
        <Choice value={decl.owner ?? 'dialogue'} options={['dialogue', 'game'] as const} onChange={v => onDecl(withOwner(decl, v ?? 'dialogue'), `Make ${name} ${v}-owned`)} testId={`${testId}-owner`} label="owner" />
      </Row>
      {game ? (
        <>
          <Row label="access"><Choice value={decl.access} options={['read', 'read_write'] as const} defaultLabel="read (default)" onChange={v => onDecl({ ...decl, access: v === 'read' ? undefined : v }, `Edit ${name} access`)} testId={`${testId}-access`} label="access" /></Row>
          <Row label="mock" hint="the value Playtest uses when no scenario sets it">{value('mock')}</Row>
        </>
      ) : (
        <>
          <Row label="scope" hint="save: kept in the save game; run: reset when a dialogue starts and when it closes"><Choice value={decl.scope} options={['save', 'run'] as const} defaultLabel="save (default)" onChange={v => onDecl({ ...decl, scope: v === 'save' ? undefined : v }, `Edit ${name} scope`)} testId={`${testId}-scope`} label="scope" /></Row>
          <Row label="default">{value('default')}</Row>
        </>
      )}
      <Row label="doc"><TextInput value={decl.doc} placeholder="what it means, for writers" onCommit={v => onDecl({ ...decl, doc: v || undefined }, `Edit ${name} doc`, `${path}.doc`)} testId={`${testId}-doc`} label="doc" /></Row>
      <Diagnostics list={diags} />
    </>
  )
}
