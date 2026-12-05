/*
 * lib/validate.ts — live validation. Started as a TS port of bdf_validate.py
 * `step_refcheck` (design §13) plus the §10a asset-field lint; expression
 * checks now run on the real parser in lib/expr.ts, so syntax errors, unknown
 * names, unknown functions and bad assignments are all reported precisely.
 */

import type { ComposedModel, Key } from '@/types/model'
import { key } from '@/types/model'
import type { AssetTypeDef } from '@/types/bdf'
import { BUILTINS, BUILTIN_BY_NAME } from '@/lib/builtins'
import {
  tryParseExpression, tryParseEffect, parseTemplate, templateExprs, templateErrors,
  collectRefs, collectCalls, walk, type Expr,
} from '@/lib/expr'

export type Severity = 'error' | 'warning'

export interface Problem {
  severity: Severity
  message: string
  /** what the problem attaches to, for inline badges */
  target:
    | { kind: 'entry'; key: Key }
    | { kind: 'link'; id: number }
    | { kind: 'variable'; name: string }
    | { kind: 'asset'; key: Key }
    | { kind: 'conversation'; key: Key }
    | { kind: 'project' }
}

export { BUILTINS }

/* ---- legacy pattern extraction: only used as a fallback when an expression
   does not parse (so a half-typed condition still yields usage hints) ---- */
const DOTTED = /\b([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+)\b/g
function regexRefs(expr: string): string[] {
  const out = new Set<string>()
  let m: RegExpExecArray | null
  DOTTED.lastIndex = 0
  while ((m = DOTTED.exec(expr)) !== null) {
    if (!BUILTINS.has(m[1].split('.')[0])) out.add(m[1])
  }
  return [...out]
}

export interface VarUsage { reads: number; writes: number }

/**
 * Per-variable read/write tally. Effects are assignment statements: the
 * left-hand side is a WRITE (and also a read for compound ops like +=), the
 * right-hand side and all conditions are READS. This is what powers the
 * "what must the engine wire up" manifest and the unused/never-set hints.
 */
export function analyzeVariableUsage(model: ComposedModel): Map<string, VarUsage> {
  const usage = new Map<string, VarUsage>()
  for (const name of Object.keys(model.variables)) usage.set(name, { reads: 0, writes: 0 })
  const ensure = (n: string) => { let u = usage.get(n); if (!u) { u = { reads: 0, writes: 0 }; usage.set(n, u) } return u }
  const isName = (n: string) => n.includes('.') || usage.has(n) || n in model.computed
  const readExpr = (e: Expr) => { for (const n of new Set(collectRefs(e).map(r => r.name))) if (isName(n)) ensure(n).reads++ }
  const addReads = (expr: string | null) => {
    if (!expr || !expr.trim()) return
    const r = tryParseExpression(expr)
    if (r.ok) readExpr(r.value)
    else for (const id of regexRefs(expr)) ensure(id).reads++
  }
  const addEffect = (expr: string | null) => {
    if (!expr || !expr.trim()) return
    const r = tryParseEffect(expr)
    if (!r.ok) { for (const id of regexRefs(expr)) ensure(id).reads++; return }
    for (const st of r.value) {
      if (st.t === 'assign') {
        ensure(st.target).writes++
        if (st.op !== '=') ensure(st.target).reads++   // compound assignment reads too
        readExpr(st.value)
      } else readExpr(st.expr)
    }
  }
  for (const e of Object.values(model.entries)) {
    addReads(e.condition); addEffect(e.effect)
    for (const f of e.fields) for (const x of templateExprs(parseTemplate(f.value ?? ''))) readExpr(x)   // inline {flag.x: ...} / {pc.Title}
    for (const v of e.menu_variants ?? []) for (const x of templateExprs(parseTemplate(v))) readExpr(x)
    if (e.check) {
      addReads(e.check.input)
      if (typeof e.check.difficulty === 'string') addReads(e.check.difficulty)
    }
  }
  for (const l of model.links) addReads(l.condition)
  for (const c of Object.values(model.computed)) addReads(c.expression)
  return usage
}

/* ---- expression checking (parser-backed) ---- */

interface ExprCtx {
  model: ComposedModel
  known: Set<string>
  extIds: Set<string>
  /** every enum member in the project, for the bare-word leniency */
  allMembers: Set<string>
  report: (severity: Severity, message: string) => void
}

function checkExpr(e: Expr, ctx: ExprCtx, assignTarget?: string): void {
  const { model } = ctx
  for (const ref of collectRefs(e)) {
    const n = ref.name
    if (ctx.known.has(n) || n.startsWith('pc.')) continue
    if (n.includes('.')) { ctx.report('error', `references unknown variable '${n}'`); continue }
    // bare word: fine when it is a member of the enum it is compared with / assigned to
    const partner = ref.comparedWith ?? assignTarget
    const members = partner ? model.variables[partner]?.members : undefined
    if (members?.includes(n)) continue
    ctx.report('warning', `'${n}' is not a known variable — it will be read as the text '${n}'. Quote it if that is intended`)
  }
  for (const call of collectCalls(e)) {
    const def = BUILTIN_BY_NAME[call.name]
    if (!def) { ctx.report('error', `calls unknown function '${call.name}()'`); continue }
    if (call.args.length < def.minArgs || call.args.length > def.maxArgs) {
      ctx.report('error', `${def.signature} takes ${def.minArgs === def.maxArgs ? def.minArgs : `${def.minArgs}–${def.maxArgs}`} argument(s), got ${call.args.length}`)
    }
    const a0 = call.args[0]
    if ((call.name === 'has_item' || call.name === 'item_count')
      && a0?.t === 'lit' && typeof a0.v === 'string' && !ctx.extIds.has(a0.v)) {
      ctx.report('error', `${call.name}('${a0.v}') has no matching asset external_id`)
    }
  }
  walk(e, n => {
    if (n.t !== 'bin' || !['<', '<=', '>', '>='].includes(n.op)) return
    for (const side of [n.a, n.b]) {
      if (side.t === 'ref' && model.variables[side.name]?.type === 'enum') {
        ctx.report('warning', `uses '${n.op}' comparison on enum '${side.name}' — ordering of enum members is engine-defined`)
      }
    }
  })
}

function checkCondition(src: string | null | undefined, what: string, ctx: ExprCtx): void {
  if (!src || !src.trim()) return
  const r = tryParseExpression(src)
  if (!r.ok) { ctx.report('error', `${what} has a syntax error: ${r.error.message}`); return }
  checkExpr(r.value, ctx)
}

function checkEffect(src: string | null, ctx: ExprCtx): void {
  if (!src || !src.trim()) return
  const r = tryParseEffect(src)
  if (!r.ok) { ctx.report('error', `effect has a syntax error: ${r.error.message}`); return }
  for (const st of r.value) {
    if (st.t === 'expr') {
      checkExpr(st.expr, ctx)
      if (st.expr.t !== 'call') ctx.report('warning', 'effect contains a statement that changes nothing (did you mean an assignment?)')
      continue
    }
    const v = ctx.model.variables[st.target]
    if (ctx.model.computed[st.target]) ctx.report('error', `effect assigns to computed variable '${st.target}'`)
    else if (!v && !st.target.startsWith('pc.')) ctx.report('error', `effect assigns to unknown variable '${st.target}'`)
    checkExpr(st.value, ctx, st.target)
    if (v && st.op === '=' && st.value.t === 'lit') {
      const lit = st.value.v
      if (v.type === 'enum' && v.members?.length && typeof lit === 'string' && !v.members.includes(lit)) {
        ctx.report('error', `effect sets enum '${v.name}' to '${lit}', which is not one of its members`)
      }
      if ((v.type === 'int' || v.type === 'float') && typeof lit !== 'number') {
        ctx.report('warning', `effect sets numeric variable '${v.name}' to a non-number`)
      }
      if (v.type === 'bool' && typeof lit !== 'boolean') {
        ctx.report('warning', `effect sets bool variable '${v.name}' to a non-boolean`)
      }
    }
    if (v && st.op !== '=' && v.type !== 'int' && v.type !== 'float') {
      ctx.report('warning', `effect uses '${st.op}' on non-numeric variable '${v.name}'`)
    }
  }
}

function checkText(text: string, ctx: ExprCtx): void {
  if (!text || !text.includes('{')) return
  const parts = parseTemplate(text)
  for (const err of templateErrors(parts)) ctx.report('error', `text has a broken {…} expression ${err.raw}: ${err.error.message}`)
  for (const e of templateExprs(parts)) checkExpr(e, ctx)
}

export function validate(model: ComposedModel): Problem[] {
  const problems: Problem[] = []
  const assetTypes: Record<string, AssetTypeDef> = (model.template.asset_types as Record<string, AssetTypeDef>) ?? {}
  const presetRes = new Set(Object.values(model.template.check_presets ?? {}).map(p => p.resolution))
  const knownNames = new Set([...Object.keys(model.variables), ...Object.keys(model.computed)])
  const extIds = new Set(
    Object.values(model.assets).map(a => a.external_id).filter((x): x is string => Boolean(x)),
  )

  const allMembers = new Set(Object.values(model.variables).flatMap(v => v.members ?? []))
  const hasPc = Object.values(model.assets).some(a => a.is_pc)
  const globalCtx = (target: Problem['target'], prefix: string): ExprCtx => ({
    model, known: knownNames, extIds, allMembers,
    report: (severity, message) => problems.push({ severity, message: `${prefix} ${message}`, target }),
  })

  // link conditions + computed expressions get the same parser-backed checks
  for (const l of model.links) checkCondition(l.condition, 'condition', globalCtx({ kind: 'link', id: l.id }, `link ${l.id}`))
  for (const c of Object.values(model.computed)) {
    checkCondition(c.expression, 'expression', globalCtx({ kind: 'variable', name: c.name }, `computed '${c.name}'`))
  }

  // variable default sanity (variables now carry their own type)
  for (const v of Object.values(model.variables)) {
    const d = v.default
    if (v.type === 'enum') {
      if (!v.members || v.members.length === 0) {
        problems.push({ severity: 'warning', message: `enum variable '${v.name}' has no members defined`, target: { kind: 'variable', name: v.name } })
      } else if (d !== null && d !== undefined && !v.members.includes(String(d))) {
        problems.push({ severity: 'error', message: `variable '${v.name}' default '${String(d)}' is not one of its enum members`, target: { kind: 'variable', name: v.name } })
      }
    }
    if ((v.type === 'int' || v.type === 'float') && d !== null && d !== undefined && typeof d !== 'number') {
      problems.push({ severity: 'warning', message: `numeric variable '${v.name}' has a non-numeric default`, target: { kind: 'variable', name: v.name } })
    }
    if (v.type === 'int' && typeof d === 'number' && !Number.isInteger(d)) {
      problems.push({ severity: 'warning', message: `int variable '${v.name}' default ${d} is not a whole number`, target: { kind: 'variable', name: v.name } })
    }
  }

  // entry-level checks
  for (const e of Object.values(model.entries)) {
    const ek = key(e.module, e.id)
    // speaker resolves
    if (e.speaker_ref !== undefined && e.speaker_ref !== null) {
      const sk = key(e.speaker_module ?? e.module, e.speaker_ref)
      if (!model.assets[sk]) {
        problems.push({ severity: 'error', message: `entry ${ek} speaker ${sk} does not resolve to a known asset`, target: { kind: 'entry', key: ek } })
      }
    }
    const ctx: ExprCtx = { model, known: knownNames, extIds, allMembers, report: (severity, message) =>
      problems.push({ severity, message: `entry ${ek} ${message}`, target: { kind: 'entry', key: ek } }) }
    checkCondition(e.condition, 'condition', ctx)
    checkEffect(e.effect, ctx)
    for (const f of e.fields) checkText(f.value ?? '', ctx)
    for (const v of e.menu_variants ?? []) checkText(v, ctx)

    // speaker assigned — a spoken node with nobody speaking is almost always an
    // oversight. A choice may lean on the project's player-character asset.
    if ((e.role === 'say' || e.role === 'choice') && (e.speaker_ref === undefined || e.speaker_ref === null)) {
      if (e.role === 'say' || !hasPc) {
        problems.push({ severity: 'error', message: `entry ${ek} has no speaker assigned`, target: { kind: 'entry', key: ek } })
      }
    }
    if (e.check) {
      const res = e.check.resolution
      if (!model.resolution_models[res] && !presetRes.has(res)) {
        problems.push({ severity: 'error', message: `entry ${ek} check uses unknown resolution '${res}'`, target: { kind: 'entry', key: ek } })
      }
      checkCondition(e.check.input, 'check input', ctx)
      if (typeof e.check.difficulty === 'string') checkCondition(e.check.difficulty, 'check difficulty', ctx)
    }

    // §10a asset-field lint (required-but-empty advisory)
    if (e.role) { /* entries have role fields, not asset schemas — skip */ }
  }

  // external_id uniqueness — duplicates break has_item()/engine references
  const extIdOwners = new Map<string, Key[]>()
  for (const a of Object.values(model.assets)) {
    if (!a.external_id) continue
    const arr = extIdOwners.get(a.external_id) ?? []
    arr.push(key(a.module, a.id))
    extIdOwners.set(a.external_id, arr)
  }
  for (const [extId, owners] of extIdOwners) {
    if (owners.length > 1) {
      for (const k of owners) {
        problems.push({ severity: 'error', message: `external_id '${extId}' is used by ${owners.length} assets — external IDs must be unique`, target: { kind: 'asset', key: k } })
      }
    }
  }

  // §10a asset field lint
  for (const a of Object.values(model.assets)) {
    const def = assetTypes[a.type]
    if (!def || !def.fields) continue
    const byTitle = new Map(a.fields.map(f => [f.title, f]))
    for (const fd of def.fields) {
      const got = byTitle.get(fd.title)
      if (fd.required && (!got || got.value.trim() === '')) {
        problems.push({ severity: 'warning', message: `asset ${a.external_id ?? key(a.module, a.id)} missing required field '${fd.title}'`, target: { kind: 'asset', key: key(a.module, a.id) } })
      }
      if (got && fd.options && fd.options.length > 0 && got.value && !fd.options.includes(got.value)) {
        problems.push({ severity: 'warning', message: `asset ${a.external_id ?? key(a.module, a.id)} field '${fd.title}' value '${got.value}' outside declared options`, target: { kind: 'asset', key: key(a.module, a.id) } })
      }
    }
  }

  // end-of-conversation discipline: every non-group entry must either continue
  // somewhere or be explicitly marked as ending the conversation. Catches
  // accidental orphans and forces an intentional decision about where a
  // conversation stops.
  const outCount = new Map<Key, number>()
  for (const l of model.links) {
    if (l.detached) continue   // a wireless Branch case leads nowhere
    const ok = key(l.origin_module, l.origin_entry_id)
    outCount.set(ok, (outCount.get(ok) ?? 0) + 1)
  }
  for (const e of Object.values(model.entries)) {
    const ek = key(e.module, e.id)
    const outs = outCount.get(ek) ?? 0
    if (outs === 0 && !e.ends_conversation) {
      problems.push({ severity: 'warning', message: `entry ${ek} is a dead end — connect it, or mark it "Ends conversation"`, target: { kind: 'entry', key: ek } })
    }
    if (e.ends_conversation && outs > 0) {
      problems.push({ severity: 'warning', message: `entry ${ek} is marked "Ends conversation" but still has outgoing links`, target: { kind: 'entry', key: ek } })
    }
  }

  // link destinations resolve (cross-module aware). A detached Branch case has
  // no live target — its destination is only the last-known one — so skip it.
  for (const l of model.links) {
    if (l.detached) continue
    const dk = key(l.destination_module, l.destination_entry_id)
    if (!model.entries[dk]) {
      problems.push({ severity: 'error', message: `link ${l.id} (origin ${l.origin_module}) → ${dk} does not resolve to a known entry`, target: { kind: 'link', id: l.id } })
    }
  }

  // roots exist + reachability (unreachable = warning)
  const adj = new Map<Key, Key[]>()
  for (const l of model.links) {
    if (l.detached) continue
    const ok = key(l.origin_module, l.origin_entry_id)
    const dk = key(l.destination_module, l.destination_entry_id)
    if (!adj.has(ok)) adj.set(ok, [])
    adj.get(ok)!.push(dk)
  }
  for (const conv of Object.values(model.conversations)) {
    const ck = key(conv.module, conv.id)
    const root = key(conv.module, conv.root_entry_id)
    if (!model.entries[root]) {
      problems.push({ severity: 'error', message: `conversation (${conv.module},${conv.id}) root_entry_id ${conv.root_entry_id} missing`, target: { kind: 'conversation', key: ck } })
      continue
    }
    const seen = new Set<Key>()
    const stack = [root]
    while (stack.length) {
      const n = stack.pop()!
      if (seen.has(n)) continue
      seen.add(n)
      for (const nx of adj.get(n) ?? []) stack.push(nx)
    }
    for (const e of Object.values(model.entries)) {
      if (e.module === conv.module && e.conversation_id === conv.id && !seen.has(key(e.module, e.id))) {
        problems.push({ severity: 'warning', message: `entry ${key(e.module, e.id)} is unreachable from conversation root ${root}`, target: { kind: 'entry', key: key(e.module, e.id) } })
      }
    }
  }

  // switch sanity — the silent N-way router. Spec is an always-on default, so
  // warn when it's unwired (flow would stop if no case matched), and flag any
  // case lacking a condition (it can't be a meaningful guarded exit).
  for (const e of Object.values(model.entries)) {
    if (e.role !== 'branch') continue
    const outs = model.links.filter(l => l.origin_module === e.module && l.origin_entry_id === e.id)
    if (!outs.some(l => l.branch === 'default')) {
      problems.push({ severity: 'warning', message: `switch #${e.id} has no default exit — flow stops if no case matches`, target: { kind: 'entry', key: key(e.module, e.id) } })
    }
    if (outs.some(l => l.branch !== 'default' && !l.condition)) {
      problems.push({ severity: 'warning', message: `switch #${e.id} has a case with no condition`, target: { kind: 'entry', key: key(e.module, e.id) } })
    }
    for (const l of outs) {
      if (l.detached) {
        problems.push({ severity: 'warning', message: `switch #${e.id} case ${l.condition ? `'${l.condition}'` : ''} has no target wire — connect it or delete the case`, target: { kind: 'entry', key: key(e.module, e.id) } })
      }
    }
  }

  return problems
}

export function problemsForEntry(problems: Problem[], k: Key): Problem[] {
  return problems.filter(p => p.target.kind === 'entry' && p.target.key === k)
}
export function problemsForLink(problems: Problem[], id: number): Problem[] {
  return problems.filter(p => p.target.kind === 'link' && p.target.id === id)
}
