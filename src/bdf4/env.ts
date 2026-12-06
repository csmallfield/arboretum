/*
 * bdf4/env.ts — where an expression's names get their values at run time
 * (spec §10.3.1, §9.3, §10.5): the EvalEnv a frame (or a rule) evaluates
 * in, rules evaluated in their own scope, entity heads, param defaults and
 * line text. eval.ts is the evaluator over compiled nodes; this module is
 * the runtime side of every state node it meets.
 *
 *   var / game / entity_var / entity_game   vars.ts, routed by the compiled kind
 *   field                                   the entity's field, against its type
 *   param                                   bound, else its default, else its type's zero
 *   result                                  only in the node a Call continues to
 *   local                                   a check model's roll / input / difficulty
 *   call                                    the host's answer, checked against `returns`
 *   rule                                    the rule's expression with its params bound,
 *                                           no partner, no roles, nested at most maxDepth
 *   seen / count                            memory keys (core.ts memoryKey)
 *
 * Every failure throws EvalFailure (eval.ts), so it fails the whole
 * expression and the site takes its fallback.
 */

import type { CEntity } from './compiled'
import type { Ctx, RuntimeCore } from './core'
import { evaluate, EvalFailure, type EvalEnv } from './eval'
import type { PackChunk } from './pack'
import { englishPlural, renderText } from './render'
import type { Uid } from './types'
import { coerce, fromJson, str, zeroValue, type Value } from './value'

export function env(rt: RuntimeCore, ctx: Ctx): EvalEnv {
  const { schema } = rt.program
  const entities = rt.entities
  return {
    entity: a => entity(rt, ctx, a),
    variable: (name, game) => {
      const vr = rt.vars.ref(name)
      if (!vr) throw new EvalFailure('eval.unresolved', `no variable "${name}"`)
      return rt.vars.read(vr, game)
    },
    entityVariable: (id, name, game) => {
      const vr = rt.vars.entityRef(id, name)
      if (!vr) throw new EvalFailure('eval.unresolved', `${id} has no variable "${name}"`)
      return rt.vars.read(vr, game)
    },
    field: (id, name) => {
      const entry = entities.entries.get(id)?.decl
      const type = entry && schema.types.get(entry.type)?.decl.fields?.[name]
      const v = type === undefined ? null : fromJson(rt.program.type(type), entry?.fields?.[name], schema, entities)
      if (!v) throw new EvalFailure('eval.unresolved', `${id} has no field "${name}"`)
      return v
    },
    param: name => {
      const v = ctx.frame.params[name] ?? (ctx.conv && paramDefault(rt, ctx.conv.chunk, name))
      if (!v) throw new EvalFailure('state.unbound', `param "${name}" has no value`)
      return v
    },
    result: () => {
      if (ctx.frame.result && ctx.frame.result.node === ctx.frame.node) return str(ctx.frame.result.value)
      throw new EvalFailure('state.unbound', '"result" is only readable in the node a Call continues to')
    },
    local: name => {
      const v = ctx.locals?.get(name)
      if (!v) throw new EvalFailure('eval.unresolved', `"${name}" is not available here`)
      return v
    },
    call: (name, args) => {
      const decl = schema.functions.get(name)?.decl
      if (!decl) throw new EvalFailure('eval.unresolved', `no function "${name}"`)
      const j = rt.host.callFunction(name, args.map(a => a.v))
      const v = j === undefined ? null : fromJson(rt.program.type(decl.returns), j, schema, entities)
      if (!v) throw new EvalFailure('host.bad_value', `${name}() returned ${JSON.stringify(j)}, not a ${decl.returns}`)
      return v
    },
    rule: (name, args) => callRule(rt, name, args),
    random: () => rt.rng.next(),
    count: (uid, memory) => rt.seen.get(rt.memoryKey(uid, memory, ctx.frame.partner)) ?? 0,
    enumIndex: (e, m) => rt.program.enumIndex(e, m),
  }
}

/**
 * A rule (§9.3), evaluated in its own scope: its params bound to `args`, no partner, no roles.
 * A failure inside throws EvalFailure, so it fails the expression that called the rule.
 */
export function callRule(rt: RuntimeCore, name: string, args: Value[]): Value {
  const decl = rt.program.schema.rules.get(name)?.decl
  if (!decl) throw new EvalFailure('eval.unresolved', `no rule "${name}"`)
  const params = Object.entries(decl.params ?? {})
  if (params.length !== args.length) throw new EvalFailure('eval.unresolved', `rule ${name} takes ${params.length} arguments, found ${args.length}`)
  const bound: Record<string, Value> = {}
  params.forEach(([p, t], i) => {
    const c = coerce(rt.program.type(t), args[i], rt.entities)
    if (!c) throw new EvalFailure('eval.type', `argument "${p}" of rule ${name} is not a ${t}`)
    bound[p] = c
  })
  if (rt.ruleDepth >= rt.maxDepth) throw new EvalFailure('flow.stack_overflow', `rules nest deeper than ${rt.maxDepth}`)
  rt.ruleDepth++
  try {
    const v = evaluate(decl.expr, env(rt, { frame: { node: '', roles: {}, params: bound } }))
    const c = coerce(rt.program.type(decl.returns), v, rt.entities)
    if (!c) throw new EvalFailure('eval.type', `rule ${name} did not evaluate to a ${decl.returns}`)
    return c
  } finally {
    rt.ruleDepth--
  }
}

/** The entity id an entity node names here: a role, partner, pc, a ref-typed param or an entity id. Throws EvalFailure. */
export function entity(rt: RuntimeCore, ctx: Ctx, a: CEntity): string {
  switch (a.k) {
    case 'role': {
      const id = ctx.frame.roles[a.name]
      if (id === undefined) throw new EvalFailure('state.unbound', `role "${a.name}" is not bound`)
      return id
    }
    case 'partner':
      if (ctx.frame.partner === undefined) throw new EvalFailure('state.unbound', 'no partner was given')
      return ctx.frame.partner
    case 'pc':
      if (rt.entities.player === null) throw new EvalFailure('state.unbound', 'there is no player entity')
      return rt.entities.player
    case 'param': {
      const v = env(rt, ctx).param(a.name)
      if (v.t !== 'ref') throw new EvalFailure('eval.type', `param "${a.name}" is not an entity`)
      return v.v
    }
    case 'entity':
      if (!rt.entities.entries.has(a.id)) throw new EvalFailure('state.unknown_entity', `no entity "${a.id}"`)
      return a.id
  }
  throw new EvalFailure('eval.unresolved', 'not an entity')
}

/** entity(), or null with the failure reported (a Line's speaker falls back to no speaker). */
export function entityOrNull(rt: RuntimeCore, ctx: Ctx, head: CEntity, at: Uid): string | null {
  try {
    return entity(rt, ctx, head)
  } catch (e) {
    if (!(e instanceof EvalFailure)) throw e
    rt.error(e.code, e.message, at)
    return null
  }
}

/** A param's default (its declared default, else its type's zero value); undefined for a ref with none. */
export function paramDefault(rt: RuntimeCore, chunk: PackChunk, name: string): Value | undefined {
  const decl = chunk.params?.[name]
  if (!decl) return undefined
  const ty = rt.program.type(decl.type)
  return (decl.default !== undefined ? fromJson(ty, decl.default, rt.program.schema, rt.entities) : zeroValue(ty, rt.program.schema)) ?? undefined
}

/** A line's text in the runtime's locale, rendered now in `ctx` (a missing text is reported and renders ''). */
export function lineText(rt: RuntimeCore, ctx: Ctx, lineUid: Uid): string {
  const t = rt.program.lineText(ctx.conv!, lineUid, rt.locale)
  if (!t) { rt.error('flow.missing_node', `no text for line ${lineUid}`, lineUid); return '' }
  return renderText(t, {
    env: env(rt, ctx), report: rt.reporter(lineUid), plural: rt.opts.plural ?? englishPlural,
    schema: rt.program.schema, entities: rt.entities,
  })
}
