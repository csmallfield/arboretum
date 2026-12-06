/*
 * bdf4/evaluate.ts — evaluate(rule, args): a rule for the host (spec §9.3,
 * §10.12).
 *
 * Works with or without a dialogue running or parked and changes no
 * dialogue state (a rule that calls random() draws from the generator).
 * `args` bind the rule's params BY NAME and are checked against their
 * types as JSON scalars (refs must name an entity, registered ones
 * included): an unknown rule, or a missing, unknown or ill-typed argument
 * refuses the call (`rule.refused`). A failure while evaluating is
 * reported like any expression failure and returned as the error. Inside
 * expressions a rule is called with positional args (env.ts callRule).
 */

import type { EvaluateResult, RuntimeCore } from './core'
import { callRule } from './env'
import { EvalFailure } from './eval'
import type { JsonScalar } from './types'
import { fromJson, toJson, type Value } from './value'

export function evaluate(rt: RuntimeCore, rule: string, args: Record<string, JsonScalar> = {}): EvaluateResult {
  const failed = (): EvaluateResult => ({ ok: false, error: rt.errors[rt.errors.length - 1] })
  const decl = rt.program.schema.rules.get(rule)?.decl
  if (!decl) { rt.error('rule.refused', `no rule "${rule}"`); return failed() }
  const params = decl.params ?? []
  const values: Value[] = []
  for (const name of Object.keys(args).sort()) if (!params.some(p => p.name === name)) { rt.error('rule.refused', `rule ${rule} has no param "${name}"`); return failed() }
  for (const { name, type: t } of params) {
    const v = Object.hasOwn(args, name) ? fromJson(rt.program.type(t), args[name], rt.program.schema, rt.entities) : null
    if (!v) { rt.error('rule.refused', `rule ${rule} needs a ${t} for "${name}", got ${JSON.stringify(args[name])}`); return failed() }
    values.push(v)
  }
  try {
    return { ok: true, value: toJson(callRule(rt, rule, values)) }
  } catch (e) {
    if (!(e instanceof EvalFailure)) throw e
    rt.error(e.code, e.message)
    return failed()
  }
}
