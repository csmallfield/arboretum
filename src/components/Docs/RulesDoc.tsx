/*
 * components/Docs/RulesDoc.tsx — rules: name (callers follow), ordered typed
 * params (callers and the rule's own expression follow), return type, the
 * expression in the rule's scope with its live type, "try it" (typed
 * argument values, evaluated against the running Playtest or the defaults:
 * editor/play/tryRule), and who calls it.
 */

import { useState } from 'react'
import { checkExprField, parseTypeName, renameRule, ruleScope, setRuleParams, tyName, type JsonScalar, type RuleDecl } from '@/bdf4'
import { RenameInput, ScalarInput, TextInput } from '@/components/Fields/Fields'
import { addRule, filesOf, refactor, removeRule, setRule } from '@/editor/doc/declEdits'
import { tryRule, type TryResult } from '@/editor/play/tryRule'
import { useDiagnosticIndex, useDoc } from '@/hooks/useProject'
import { usePlayStore } from '@/store/playStore'
import { useViewStore } from '@/store/viewStore'
import { ArgsEditor, DocExprField } from './ArgsEditor'
import { chooseFile, deleteWithUsages, DOTTED, Diagnostics, DocShell, nameCheck, Row, run, Sect, severityUnder, styles, TypeSelect, typeOptions, Usages, useDiagnosticsUnder, useUsages } from './common'

export function RulesDoc() {
  const doc = useDoc()
  const diag = useDiagnosticIndex()
  const selected = useViewStore(s => s.docItem.rules)
  const usages = useUsages(selected ? { kind: 'rule', name: selected } : null)
  const d = doc && selected ? doc.project.schema.rules.get(selected) : undefined
  const diags = useDiagnosticsUnder(d?.file, d?.path ?? '')
  if (!doc) return null
  const items = [...doc.project.schema.rules].sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, x]) => ({ key: n, label: n, meta: `→ ${x.decl.returns}`, severity: severityUnder(diag?.index.byFile.get(x.file), x.path) }))
  const add = async () => {
    const r = await chooseFile('rules', 'New rule', [
      { key: 'name', label: 'name (dotted: vendor.price)', validate: nameCheck(DOTTED, v => doc.project.schema.rules.has(v) || doc.project.schema.functions.has(v)) },
      { key: 'returns', label: 'returns', options: typeOptions(doc.project) },
    ])
    if (!r) return
    const zero: Record<string, string> = { bool: 'true', int: '0', float: '0.0', string: "''" }
    if (run(addRule(doc, r.path, r.values.name, { returns: r.values.returns, expr: zero[r.values.returns] ?? 'true' }))) useViewStore.getState().selectDocItem('rules', r.values.name)
  }
  const rule = d?.decl
  return (
    <DocShell kind="rules" title="Rules" sub="named, typed expressions shared by dialogue and the game" items={items} selected={selected}
      actions={<button className={styles.primary} onClick={add} data-testid="add-rule">+ Rule</button>}>
      {rule && d && selected ? <RuleDetail key={selected} name={selected} rule={rule} file={d.file} path={d.path} diags={diags} usagesCount={usages.length}
        onDelete={() => void deleteWithUsages(selected, usages, () => removeRule(doc, selected))} /> : <p className={styles.empty}>Pick a rule, or add one.</p>}
    </DocShell>
  )
}

function RuleDetail({ name, rule, file, path, diags, onDelete }: { name: string; rule: RuleDecl; file: string; path: string; diags: ReturnType<typeof useDiagnosticsUnder>; usagesCount: number; onDelete: () => void }) {
  const doc = useDoc()!
  const controller = usePlayStore(s => s.controller)
  const [args, setArgs] = useState<Record<string, JsonScalar>>({})
  const [result, setResult] = useState<TryResult | null>(null)
  const scope = ruleScope(doc.project, rule)
  const ty = parseTypeName(rule.returns, doc.project.schema)
  const check = checkExprField(rule.expr, scope, ty ? { k: 'type', ty } : { k: 'any' })
  const set = (next: RuleDecl, label: string, co?: string) => run(setRule(doc, name, next, label, co))
  const firstOf = (type: string) => (type.startsWith('ref:') ? [...doc.project.entities.entries].find(([, e]) => e.decl.type === type.slice(4))?.[0] : undefined)
  const argValues: Record<string, JsonScalar> = {}
  for (const p of rule.params ?? []) { const v = args[p.name] ?? firstOf(p.type); if (v !== undefined) argValues[p.name] = v }
  return (
    <>
      <div className={styles.detailHead}><span className={styles.detailTitle}>{name}</span><span className={styles.file}>{file}</span></div>
      <Row label="name"><RenameInput value={name} label="rule name" testId="rule-name" onRename={to => { const ok = run(refactor(doc, renameRule(doc.project, filesOf(doc), name, to), `Rename ${name} → ${to}`), `Renamed ${name} → ${to}`); if (ok) useViewStore.getState().selectDocItem('rules', to); return ok }} /></Row>
      <Sect title="Params (positional)" />
      <ArgsEditor what="param" testId="rule-params" args={rule.params ?? []} onApply={(params, mapping) => run(refactor(doc, setRuleParams(doc.project, filesOf(doc), name, params, mapping), `Params of ${name}`), `Params of ${name} changed`)} />
      <Row label="returns"><TypeSelect value={rule.returns} onChange={t => set({ ...rule, returns: t }, `${name} returns ${t}`)} testId="rule-returns" /></Row>
      <Row label="expression">
        <DocExprField value={rule.expr} scope={scope} expected={ty ? { k: 'type', ty } : { k: 'any' }} testId="rule-expr" onCommit={src => set({ ...rule, expr: src }, `Edit ${name}`, `${path}.expr`)} />
      </Row>
      <Row label="type"><span className={check.diagnostics.length ? styles.error : styles.result} data-testid="rule-type">{check.type ? tyName(check.type) : '?'}{check.diagnostics.length ? ` — ${check.diagnostics[0].message}` : ''}</span></Row>
      <Row label="doc"><TextInput value={rule.doc} onCommit={v => set({ ...rule, doc: v || undefined }, `Edit ${name} doc`, `${path}.doc`)} label="doc" /></Row>
      <Diagnostics list={diags} />
      <Sect title="Try it" />
      <div className={styles.card} data-testid="try-it">
        {(rule.params ?? []).map(p => (
          <Row key={p.name} label={`${p.name}: ${p.type}`}><ScalarInput type={p.type} value={argValues[p.name]} entities={doc.project.entities} enums={doc.project.schema.enums} label={p.name} testId={`try-${p.name}`} onCommit={v => setArgs(a => ({ ...a, [p.name]: v }))} /></Row>
        ))}
        <div className={styles.buttons}>
          <button className={styles.primary} data-testid="try-evaluate" onClick={() => setResult(tryRule(doc.project, doc.revision, name, argValues, controller))}>Evaluate</button>
          <span className={styles.hint}>{controller?.revision === doc.revision ? 'against the running Playtest state' : 'against the defaults and mocks (no current Playtest run)'}</span>
        </div>
        {result && <div className={result.ok ? styles.result : styles.error} data-testid="try-result">= {result.text} <span className={styles.hint}>({result.against})</span></div>}
      </div>
      <Usages target={{ kind: 'rule', name }} title="Called by" />
      <div className={styles.buttons} style={{ marginTop: 16 }}><button className={styles.danger} onClick={onDelete}>Delete rule</button></div>
    </>
  )
}
