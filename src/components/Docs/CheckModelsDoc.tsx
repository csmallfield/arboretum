/*
 * components/Docs/CheckModelsDoc.tsx — check models: roll notation, the
 * compare condition, outcomes (renamed in every Check that uses the model;
 * a removed one's wires dropped and an added one's open ports reported),
 * pass / fail, and the auto rules — each expression checked in the model's
 * own scope (roll, input, difficulty).
 */

import { useState } from 'react'
import { globalScope, parseTypeName, renameCheckModel, setOutcomes, type CheckModelDecl, type Ty } from '@/bdf4'
import { Choice, RenameInput, TextInput } from '@/components/Fields/Fields'
import { addDecl, declared, filesOf, refactor, removeDecl, setDecl } from '@/editor/doc/declEdits'
import { useDiagnosticIndex, useDoc } from '@/hooks/useProject'
import { useViewStore } from '@/store/viewStore'
import { DocExprField } from './ArgsEditor'
import { chooseFile, deleteWithUsages, Diagnostics, DocShell, IDENT, nameCheck, Row, run, Sect, severityUnder, styles, Usages, useDiagnosticsUnder, useUsages } from './common'

const ROLL = /^\d+d\d+([+-]\d+)?$/

export function CheckModelsDoc() {
  const doc = useDoc()
  const diag = useDiagnosticIndex()
  const selected = useViewStore(s => s.docItem.checkModels)
  const usages = useUsages(selected ? { kind: 'checkModel', name: selected } : null)
  const d = doc && selected ? declared(doc, 'check_models').get(selected) : undefined
  const diags = useDiagnosticsUnder(d?.file, d?.path ?? '')
  if (!doc) return null
  const items = [...declared(doc, 'check_models')].sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, x]) => ({ key: n, label: n, meta: (x.decl as CheckModelDecl).outcomes.join('/'), severity: severityUnder(diag?.index.byFile.get(x.file), x.path) }))
  const add = async () => {
    const r = await chooseFile('schema', 'New check model', [{ key: 'name', label: 'name', validate: nameCheck(IDENT, v => doc.project.schema.checkModels.has(v)) }])
    if (!r) return
    if (run(addDecl(doc, r.path, 'check_models', r.values.name, { roll: '1d20', compare: 'roll + input >= difficulty', outcomes: ['success', 'failure'] } satisfies CheckModelDecl))) useViewStore.getState().selectDocItem('checkModels', r.values.name)
  }
  const m = d?.decl as CheckModelDecl | undefined
  const set = (next: CheckModelDecl, label: string, co?: string) => run(setDecl(doc, 'check_models', selected!, next, label, co))
  const ty = (t: string) => parseTypeName(t, doc.project.schema) as Ty
  const scope = m ? globalScope(doc.project, new Map<string, Ty>([['input', ty('float')], ['difficulty', ty('float')], ...(m.roll ? [['roll', ty('int')] as [string, Ty]] : [])])) : null
  return (
    <DocShell kind="checkModels" title="Check models" items={items} selected={selected} actions={<button className={styles.primary} onClick={add} data-testid="add-check-model">+ Check model</button>}>
      {m && d && selected && scope ? (
        <>
          <div className={styles.detailHead}><span className={styles.detailTitle}>{selected}</span><span className={styles.file}>{d.file}</span></div>
          <Row label="name"><RenameInput value={selected} label="model name" onRename={to => { const ok = run(refactor(doc, renameCheckModel(doc.project, filesOf(doc), selected, to), `Rename ${selected} → ${to}`), `Renamed ${selected} → ${to}`); if (ok) useViewStore.getState().selectDocItem('checkModels', to); return ok }} /></Row>
          <Row label="roll" hint="dice notation: 1d20, 2d6+1; empty for no roll">
            <TextInput value={m.roll} mono placeholder="no roll" testId="model-roll" label="roll" validate={v => (v && !ROLL.test(v) ? 'NdM or NdM±K' : null)}
              onCommit={v => set({ ...m, roll: v || undefined }, `Edit ${selected} roll`, `${d.path}.roll`)} />
          </Row>
          <Row label="compare" hint="true takes pass, false takes fail">
            <DocExprField value={m.compare} scope={scope} expected={{ k: 'bool' }} testId="model-compare" onCommit={src => set({ ...m, compare: src }, `Edit ${selected} compare`, `${d.path}.compare`)} />
          </Row>
          <Sect title="Outcomes" count={m.outcomes.length} />
          <OutcomesEditor outcomes={m.outcomes} onApply={(o, mapping) => run(refactor(doc, setOutcomes(doc.project, filesOf(doc), selected, o, mapping), `Outcomes of ${selected}`), `Outcomes of ${selected} changed`)} />
          <Row label="pass"><Choice value={m.pass} options={m.outcomes} defaultLabel={`${m.outcomes[0]} (first)`} onChange={v => set({ ...m, pass: v }, `${selected} pass`)} label="pass" /></Row>
          <Row label="fail"><Choice value={m.fail} options={m.outcomes} defaultLabel={`${m.outcomes[m.outcomes.length - 1]} (last)`} onChange={v => set({ ...m, fail: v }, `${selected} fail`)} label="fail" /></Row>
          <Sect title="Auto (tried in outcome order before compare)" />
          {m.outcomes.map(o => (
            <Row key={o} label={o}>
              <DocExprField value={m.auto?.[o] ?? ''} optional scope={scope} expected={{ k: 'bool' }} placeholder="never automatic" testId={`model-auto-${o}`}
                onCommit={src => { const auto = { ...m.auto }; if (src.trim()) auto[o] = src; else delete auto[o]; set({ ...m, auto: Object.keys(auto).length ? auto : undefined }, `Edit ${selected} auto ${o}`, `${d.path}.auto.${o}`) }} />
            </Row>
          ))}
          <Row label="doc"><TextInput value={m.doc} onCommit={v => set({ ...m, doc: v || undefined }, `Edit ${selected} doc`, `${d.path}.doc`)} label="doc" /></Row>
          <Diagnostics list={diags} />
          <Usages target={{ kind: 'checkModel', name: selected }} title="Checks using it" />
          <div className={styles.buttons} style={{ marginTop: 16 }}><button className={styles.danger} onClick={() => void deleteWithUsages(selected, usages, () => removeDecl(doc, 'check_models', selected))}>Delete model</button></div>
        </>
      ) : <p className={styles.empty}>Pick a check model, or add one.</p>}
    </DocShell>
  )
}

function OutcomesEditor({ outcomes, onApply }: { outcomes: readonly string[]; onApply: (o: string[], mapping: (number | null)[]) => boolean }) {
  const init = () => outcomes.map((o, i) => ({ name: o, from: i as number | null }))
  const [draft, setDraft] = useState(init)
  const [base, setBase] = useState(outcomes.join())
  if (outcomes.join() !== base) { setBase(outcomes.join()); setDraft(init()) }
  const changed = draft.map(x => x.name).join() !== base || draft.some((x, i) => x.from !== i)
  const names = draft.map(x => x.name)
  const bad = draft.length < 2 || draft.some((x, i) => !IDENT.test(x.name) || names.indexOf(x.name) !== i)
  return (
    <div className={styles.card} data-testid="outcomes">
      {draft.map((x, i) => (
        <div key={i} className={styles.listRow}>
          <input className={styles.select} value={x.name} onChange={e => setDraft(d => d.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} aria-label={`outcome ${i + 1}`} data-testid={`outcome-${i}`} onKeyDown={e => e.stopPropagation()} style={{ fontFamily: 'var(--font-mono)' }} />
          <button className={styles.mini} onClick={() => setDraft(d => d.filter((_, j) => j !== i))} aria-label={`Remove ${x.name}`}>×</button>
          {x.from === null && <span className={styles.hint}>new</span>}
        </div>
      ))}
      <div className={styles.buttons}>
        <button className={styles.btn} onClick={() => setDraft(d => [...d, { name: `outcome${d.length + 1}`, from: null }])}>+ Outcome</button>
        {changed && <>
          <button className={styles.primary} disabled={bad} onClick={() => { if (onApply(names, draft.map(x => x.from))) setBase('') }} data-testid="outcomes-apply">Apply (renames Checks' outcomes)</button>
          <button className={styles.btn} onClick={() => setDraft(init())}>Reset</button>
        </>}
      </div>
    </div>
  )
}
