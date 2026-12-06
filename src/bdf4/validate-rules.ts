/*
 * bdf4/validate-rules.ts — checks on rules (rules/**\/*.rules.json, spec §9.3).
 *
 * A rule is a named, typed expression with optional typed params and a
 * declared return type. Checks, per rule:
 *
 *   - its name: not a builtin function or a reserved name (name.reserved),
 *     not also a declared function (decl.duplicate: rules and functions
 *     share one namespace, the one calls are written in);
 *   - its params: valid types, names that are not reserved and do not read
 *     another way (an entity id, an enum, the head of a variable);
 *   - its return type, and its expression, type-checked in the rule scope
 *     (model.ts ruleScope: schema variables, entities and its params — no
 *     partner, no roles, no result), assignable to the return type;
 *   - recursion: a rule that calls itself, directly or through other rules,
 *     is rule.recursive (reported on every rule of the cycle), so evaluating
 *     a rule always terminates.
 */

import { at, diag, place, type Diagnostic } from './diagnostics'
import { walkExpr } from './expr'
import { ruleScope, type Project } from './model'
import { BUILTIN_FUNCTIONS, RESERVED_NAMES } from './names'
import { assignable, parseTypeName, resolveName, tyName, T } from './scope'
import { checkExpr } from './typecheck'
import { stronglyConnected } from './validate-flow'
import { describeResolution } from './validate-schema'

export function validateRules(project: Project): Diagnostic[] {
  const out: Diagnostic[] = []
  const { schema, entities } = project
  const calls = new Map<string, string[]>()

  for (const [name, { decl, file, path }] of schema.rules) {
    const emit = (code: Diagnostic['code'], message: string, p = path) => out.push(diag(code, message, { file, path: p }))
    const head = name.split('.')[0]
    if (BUILTIN_FUNCTIONS.has(name) || RESERVED_NAMES.has(name) || RESERVED_NAMES.has(head)) emit('name.reserved', `"${name}" is reserved and cannot name a rule`)
    const fn = schema.functions.get(name)
    if (fn) emit('decl.duplicate', `"${name}" is also a function (${fn.file}); rules and functions share one namespace`)

    const seenParams = new Set<string>()
    ;(decl.params ?? []).forEach(({ name: param, type: t }, i) => {
      const p = at(at(path, 'params'), i)
      if (!parseTypeName(t, schema)) emit('ref.unknown_type', `"${t}" is not a type`, at(p, 'type'))
      if (seenParams.has(param)) emit('decl.duplicate', `rule ${name} declares param "${param}" twice`, at(p, 'name'))
      seenParams.add(param)
      if (RESERVED_NAMES.has(param)) emit('name.reserved', `"${param}" is reserved and cannot name a param`, at(p, 'name'))
      else if (entities.entries.has(param)) emit('name.ambiguous', `param "${param}" has the same name as an entity id`, at(p, 'name'))
      else if (schema.enums.has(param)) emit('name.ambiguous', `param "${param}" has the same name as an enum`, at(p, 'name'))
    })
    const scope = ruleScope(project, decl)
    for (const [v, vd] of schema.variables) {
      const vh = v.split('.')[0]
      const pi = (decl.params ?? []).findIndex(p => p.name === vh)
      if (pi < 0) continue
      const other = resolveName(v, scope, { skipVariables: true })
      if (other.k !== 'error') emit('name.ambiguous', `variable "${v}" (${vd.file}) also reads as ${describeResolution(other.k)} in this rule`, at(at(at(path, 'params'), pi), 'name'))
    }

    const ret = parseTypeName(decl.returns, schema)
    if (!ret) emit('ref.unknown_type', `"${decl.returns}" is not a type`, at(path, 'returns'))
    const ep = at(path, 'expr')
    const r = checkExpr(decl.expr, scope)
    for (const d of r.diagnostics) out.push(place(d, { file, path: ep }))
    if (r.diagnostics.length === 0 && !assignable(ret ?? T.unknown, r.type)) emit('type.mismatch', `the rule returns ${decl.returns}, but its expression is ${tyName(r.type)}`, ep)

    const callees: string[] = []
    if (r.expr) walkExpr(r.expr, e => { if (e.k === 'call' && schema.rules.has(e.callee) && !schema.functions.has(e.callee)) callees.push(e.callee) })
    calls.set(name, callees)
  }

  for (const scc of stronglyConnected([...calls.keys()], u => calls.get(u) ?? [])) {
    if (scc.length === 1 && !(calls.get(scc[0]) ?? []).includes(scc[0])) continue
    const cycle = [...scc].sort()
    for (const name of cycle) {
      const { file, path } = schema.rules.get(name)!
      out.push(diag('rule.recursive', cycle.length === 1 ? `rule "${name}" calls itself` : `rules ${cycle.join(', ')} call each other`, { file, path: at(path, 'expr') }))
    }
  }
  return out
}
