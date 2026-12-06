/*
 * bdf4/eval.ts — evaluating compiled expressions at run time (spec §10.3.1,
 * §10.5). The input is the pack's compiled form (compiled.ts); this module
 * never sees expression source, resolves a name or infers a type.
 *
 * Semantics, node by node (the table in spec §10.3.1):
 *
 *   - literals are values as tagged; an enum literal is its member;
 *   - state nodes read through an EvalEnv (the runtime supplies one per frame);
 *   - add / sub / mul / div / mod / neg compute in their `type`: `int` needs
 *     two int values and truncates toward zero (% takes the dividend's sign);
 *     `float` converts both sides to float. Division or % by zero fails, and
 *     so does every result outside the value range (checked(), below): an
 *     int beyond ±(2^53 − 1), a float that is NaN or infinite;
 *   - concat joins two strings;
 *   - eq / ne compare numbers numerically across int and float, other values
 *     by kind and value; lt le gt ge compare two numbers (`number`) or two
 *     members of one enum by declaration index (`enum`);
 *   - and / or short-circuit; cond evaluates only the branch taken; call
 *     arguments and operands are evaluated left to right;
 *   - seen is count > 0; random is one draw; random_int one draw, an int in
 *     [min, max] (rng.ts).
 *
 * ── The value range (spec §10.6), in one place: checked() ──
 *
 * Every int and float the evaluator produces — a literal, an arithmetic
 * result, a random_int span — passes through checked(), which fails with
 * eval.out_of_range when an int falls outside ±(2^53 − 1) or a float is NaN
 * or infinite. Values from the host, saves and setups are range-checked where
 * they enter (value.ts fromJson). JavaScript computes int arithmetic in
 * doubles; because rounding is monotonic, a double result inside the range
 * is exact and an exact result outside it rounds to a double outside it, so
 * one comparison after the operation is the whole check.
 *
 * ── The failure rule (spec §10.5), in one place ──
 *
 * Evaluation never throws out of the runtime. A failure anywhere inside an
 * expression (division by zero, random_int with max < min, a host value of
 * the wrong type, an unbound role or partner, a name a stale pack cannot
 * resolve, a value of the wrong kind for its node) fails the WHOLE
 * expression: it is reported once as a runtime error and the site takes its
 * fallback:
 *
 *   site                                   fallback
 *   when (node, variant, option, case,     false
 *     include row, dispatch, check auto)
 *   check model compare                    false (the model's fail outcome)
 *   check input or difficulty              the Check takes its fail outcome, no roll
 *   set … to                               the action is skipped
 *   command argument                       the command is skipped
 *   call / jump argument                   the param's default, else its zero value;
 *                                          a role (or a handed partner) stays unbound
 *   text placeholder (render.ts)           the placeholder renders as ''
 *
 * evalGate() and evalValue() below are the only entry points the runtime
 * uses for expressions, so the first two rows are implemented here; the
 * others are the callers' handling of an undefined evalValue().
 */

import type { CEntity, CExpr, Memory, NumType } from './compiled'
import type { RuntimeErrorCode } from './runtime-errors'
import { bool, float, int, INT_MAX, isNum, ref, sameValue, str, type Value } from './value'

/** A failure inside evaluation; caught by evalGate/evalValue and render.ts, never escapes the runtime. */
export class EvalFailure {
  readonly code: RuntimeErrorCode
  readonly message: string
  constructor(code: RuntimeErrorCode, message: string) {
    this.code = code
    this.message = message
  }
}

/** Where state comes from; each method throws EvalFailure when it has no value. */
export interface EvalEnv {
  /** the entity id an entity node names here */
  entity(a: CEntity): string
  /** a global variable; `game` says the compiled node read it through the host */
  variable(name: string, game: boolean): Value
  /** a per-entity variable of an entity id */
  entityVariable(id: string, name: string, game: boolean): Value
  field(id: string, name: string): Value
  param(name: string): Value
  result(): Value
  local(name: string): Value
  /** a declared (game) function */
  call(name: string, args: Value[]): Value
  /** a rule, evaluated in its own scope (its params bound to args); a failure inside fails the caller's expression */
  rule(name: string, args: Value[]): Value
  random(): number
  /** the count of a node or line uid under its conversation's memory mode */
  count(uid: string, memory: Memory): number
  /** an enum member's declaration index */
  enumIndex(enumName: string, member: string): number
}

export type Report = (code: RuntimeErrorCode, message: string) => void

/** A gate: an absent when passes; a failed one is false. */
export function evalGate(c: CExpr | undefined, env: EvalEnv, report: Report): boolean {
  if (!c) return true
  const v = evalValue(c, env, report)
  if (v === undefined) return false
  if (v.t !== 'bool') { report('eval.type', 'a condition did not evaluate to bool'); return false }
  return v.v
}

/** A value, or undefined when evaluation failed (already reported). */
export function evalValue(c: CExpr, env: EvalEnv, report: Report): Value | undefined {
  try {
    return evaluate(c, env)
  } catch (e) {
    if (e instanceof EvalFailure) { report(e.code, e.message); return undefined }
    throw e
  }
}

const fail = (code: RuntimeErrorCode, message: string): never => { throw new EvalFailure(code, message) }

/** The value range (spec §10.6): an int within ±(2^53 − 1), a finite float; anything else fails. */
export function checked(v: Value): Value {
  if (v.t === 'int' && !(Math.abs(v.v) <= INT_MAX)) return fail('eval.out_of_range', `an int result is outside ±(2^53 − 1)`)
  if (v.t === 'float' && !Number.isFinite(v.v)) return fail('eval.out_of_range', `a float result is not finite`)
  return v
}

function truth(v: Value, op: string): boolean {
  return v.t === 'bool' ? v.v : fail('eval.type', `'${op}' needs bool, found ${v.t}`)
}

/** Evaluate, throwing EvalFailure on a runtime failure. */
export function evaluate(e: CExpr, env: EvalEnv): Value {
  switch (e.k) {
    case 'int': return checked(int(e.v))
    case 'float': return checked(float(e.v))
    case 'bool': return bool(e.v)
    case 'str': return str(e.v)
    case 'enum': return { t: 'enum', e: e.enum, v: e.member }
    case 'entity': case 'role': case 'partner': case 'pc': return ref(env.entity(e))
    case 'var': case 'game': return env.variable(e.name, e.k === 'game')
    case 'entity_var': case 'entity_game': return env.entityVariable(env.entity(e.of), e.name, e.k === 'entity_game')
    case 'field': return env.field(env.entity(e.of), e.name)
    case 'param': return env.param(e.name)
    case 'result': return env.result()
    case 'local': return env.local(e.name)
    case 'seen': return bool(env.count(e.uid, e.memory) > 0)
    case 'count': return int(env.count(e.uid, e.memory))
    case 'random': return float(env.random())
    case 'random_int': {
      const lo = intOf(evaluate(e.min, env), 'random')
      const hi = intOf(evaluate(e.max, env), 'random')
      if (hi < lo) return fail('eval.bad_range', `random(${lo}, ${hi}): max is below min`)
      const span = checked(int(hi - lo + 1)).v as number
      return int(lo + Math.floor(env.random() * span))
    }
    case 'call': {
      const args = e.args.map(a => evaluate(a, env))
      return env.call(e.fn, args)
    }
    case 'rule': {
      const args = e.args.map(a => evaluate(a, env))
      return env.rule(e.name, args)
    }
    case 'not': return bool(!truth(evaluate(e.a, env), 'not'))
    case 'neg': {
      const v = evaluate(e.a, env)
      return checked(e.type === 'int' ? int(-intOf(v, '-')) : float(-numOf(v, '-')))
    }
    case 'add': case 'sub': case 'mul': case 'div': case 'mod':
      return arithmetic(e.k, e.type, evaluate(e.a, env), evaluate(e.b, env))
    case 'concat': {
      const a = evaluate(e.a, env)
      const b = evaluate(e.b, env)
      if (a.t !== 'string' || b.t !== 'string') return fail('eval.type', `concatenation needs two strings, found ${a.t} and ${b.t}`)
      return str(a.v + b.v)
    }
    case 'eq': return bool(sameValue(evaluate(e.a, env), evaluate(e.b, env)))
    case 'ne': return bool(!sameValue(evaluate(e.a, env), evaluate(e.b, env)))
    case 'lt': case 'le': case 'gt': case 'ge': {
      const a = evaluate(e.a, env)
      const b = evaluate(e.b, env)
      let x: number, y: number
      if (e.type === 'number') { x = numOf(a, e.k); y = numOf(b, e.k) } else {
        if (a.t !== 'enum' || b.t !== 'enum' || a.e !== b.e) return fail('eval.type', `'${e.k}' compares two members of one enum, found ${a.t} and ${b.t}`)
        x = env.enumIndex(a.e, a.v)
        y = env.enumIndex(b.e, b.v)
      }
      return bool(e.k === 'lt' ? x < y : e.k === 'le' ? x <= y : e.k === 'gt' ? x > y : x >= y)
    }
    case 'and': return bool(truth(evaluate(e.a, env), 'and') && truth(evaluate(e.b, env), 'and'))
    case 'or': return bool(truth(evaluate(e.a, env), 'or') || truth(evaluate(e.b, env), 'or'))
    case 'cond': return truth(evaluate(e.test, env), '?:') ? evaluate(e.then, env) : evaluate(e.else, env)
  }
  return fail('eval.unresolved', `unknown expression node "${(e as { k?: unknown }).k}"`)
}

function numOf(v: Value, op: string): number {
  return isNum(v) ? v.v : fail('eval.type', `'${op}' needs numbers, found ${v.t}`)
}

function intOf(v: Value, op: string): number {
  return v.t === 'int' ? v.v : fail('eval.type', `'${op}' needs ints, found ${v.t}`)
}

/** add sub mul div mod in a static numeric type, the result range-checked. Throws EvalFailure. */
function arithmetic(op: 'add' | 'sub' | 'mul' | 'div' | 'mod', type: NumType, a: Value, b: Value): Value {
  const ints = type === 'int'
  const x = ints ? intOf(a, op) : numOf(a, op)
  const y = ints ? intOf(b, op) : numOf(b, op)
  const make = ints ? int : float
  switch (op) {
    case 'add': return checked(make(x + y))
    case 'sub': return checked(make(x - y))
    case 'mul': return checked(make(x * y))
    default:
      if (y === 0) return fail('eval.division_by_zero', `${op} by zero`)
      if (op === 'div') return checked(make(ints ? Math.trunc(x / y) : x / y))
      return checked(make(x % y))
  }
}
