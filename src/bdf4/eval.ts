/*
 * bdf4/eval.ts — evaluating expressions at run time (spec §9.1, §10.5).
 *
 * compileExpr() parses an expression and resolves every name once, in the
 * scope of the conversation it belongs to (scope.ts resolveName — the same
 * rule the type checker uses); the runtime caches the result per source
 * string. evaluate() then runs the AST against an EvalEnv that reads state.
 *
 * Semantics, given that the type checker has already accepted the input:
 *
 *   - int and float mix (float if either side is); int / int and int % int
 *     truncate toward zero; % takes the sign of the dividend (as in C,
 *     JavaScript and GDScript);
 *   - + on two strings concatenates;
 *   - == compares numbers numerically across int and float, other values by
 *     kind and value; < <= > >= compare numbers, or ordered-enum members by
 *     their index in the declaration;
 *   - and / or short-circuit and return bool; ?: evaluates only the branch
 *     taken; call arguments and operands are evaluated left to right;
 *   - seen(uid) is count(uid) > 0; random() is one draw; random(a, b) is one
 *     draw, an int in [a, b] (rng.ts).
 *
 * ── The failure rule (spec §10.5), in one place ──
 *
 * Evaluation never throws out of the runtime. A failure anywhere inside an
 * expression (division by zero, random with max < min, a host value of the
 * wrong type, an unbound role or partner, a name a stale pack cannot
 * resolve) fails the WHOLE expression: it is reported once as a runtime
 * error and the site takes its fallback:
 *
 *   site                                   fallback
 *   when (node, variant, option, case,     false
 *     include row, dispatch, check auto)
 *   check model compare                    false (the model's fail outcome)
 *   check input or difficulty              the Check takes its fail outcome, no roll
 *   set … to                               the action is skipped
 *   command argument                       the command is skipped
 *   call / jump argument                   the param's default, else its zero value;
 *                                          a role stays unbound
 *   text placeholder (render.ts)           the placeholder renders as ''
 *
 * evalGate() and evalValue() below are the only entry points the runtime
 * uses for expressions, so the first two rows are implemented here; the
 * others are the callers' handling of an undefined evalValue().
 */

import { parseExpr, walkExpr, type Expr } from './expr'
import type { RuntimeErrorCode } from './runtime-errors'
import { resolveName, type Resolution, type Scope } from './scope'
import { bool, float, int, isNum, sameValue, str, type Value } from './value'

export interface Compiled {
  /** absent when the source does not parse (only possible in a stale pack) */
  expr?: Expr
  names: Map<Expr, Resolution>
}

export function compileExpr(src: string, scope: Scope): Compiled {
  const parsed = parseExpr(src)
  if (!parsed.ok) return { names: new Map() }
  return compileParsed(parsed.expr, scope)
}

export function compileParsed(expr: Expr, scope: Scope): Compiled {
  const names = new Map<Expr, Resolution>()
  walkExpr(expr, e => { if (e.k === 'name') names.set(e, resolveName(e.name, scope)) })
  return { expr, names }
}

/** A failure inside evaluation; caught by evalGate/evalValue and render.ts, never escapes the runtime. */
export class EvalFailure {
  readonly code: RuntimeErrorCode
  readonly message: string
  constructor(code: RuntimeErrorCode, message: string) {
    this.code = code
    this.message = message
  }
}

export interface EvalEnv {
  /** the value a resolved name reads (every kind except enum_member and error) */
  read(r: Resolution): Value
  /** a declared (game) function */
  call(name: string, args: Value[]): Value
  random(): number
  count(uid: string): number
  enumMembers(name: string): readonly string[] | undefined
}

export type Report = (code: RuntimeErrorCode, message: string) => void

/** A gate: an absent when passes; a failed one is false. */
export function evalGate(c: Compiled | undefined, env: EvalEnv, report: Report): boolean {
  if (!c) return true
  const v = evalValue(c, env, report)
  if (v === undefined) return false
  if (v.t !== 'bool') { report('eval.type', 'a condition did not evaluate to bool'); return false }
  return v.v
}

/** A value, or undefined when evaluation failed (already reported). */
export function evalValue(c: Compiled, env: EvalEnv, report: Report): Value | undefined {
  try {
    return evaluate(c, env)
  } catch (e) {
    if (e instanceof EvalFailure) { report(e.code, e.message); return undefined }
    throw e
  }
}

/** Evaluate, throwing EvalFailure on a runtime failure. */
export function evaluate(c: Compiled, env: EvalEnv): Value {
  if (!c.expr) throw new EvalFailure('eval.unresolved', 'the expression does not parse')
  return new Evaluator(c.names, env).ev(c.expr)
}

const fail = (code: RuntimeErrorCode, message: string): never => { throw new EvalFailure(code, message) }

function num(v: Value, op: string): { t: 'int' | 'float'; v: number } {
  return isNum(v) ? v : fail('eval.type', `'${op}' needs numbers, found ${v.t}`)
}

class Evaluator {
  private readonly names: Map<Expr, Resolution>
  private readonly env: EvalEnv
  constructor(names: Map<Expr, Resolution>, env: EvalEnv) {
    this.names = names
    this.env = env
  }

  private truth(e: Expr, op: string): boolean {
    const v = this.ev(e)
    return v.t === 'bool' ? v.v : fail('eval.type', `'${op}' needs bool, found ${v.t}`)
  }

  ev(e: Expr): Value {
    switch (e.k) {
      case 'number': return e.int ? int(e.value) : float(e.value)
      case 'string': return str(e.value)
      case 'bool': return bool(e.value)
      case 'name': {
        const r = this.names.get(e)
        if (!r || r.k === 'error') return fail('eval.unresolved', `"${e.name}" does not resolve`)
        if (r.k === 'enum_member') return { t: 'enum', e: r.enumName, v: r.member }
        return this.env.read(r)
      }
      case 'unary': {
        if (e.op === 'not') return bool(!this.truth(e.operand, 'not'))
        const v = num(this.ev(e.operand), '-')
        return v.t === 'int' ? int(-v.v) : float(-v.v)
      }
      case 'cond': return this.truth(e.test, '?:') ? this.ev(e.then) : this.ev(e.else)
      case 'call': return this.call(e)
      case 'binary': {
        if (e.op === 'and') return bool(this.truth(e.left, 'and') && this.truth(e.right, 'and'))
        if (e.op === 'or') return bool(this.truth(e.left, 'or') || this.truth(e.right, 'or'))
        const a = this.ev(e.left)
        const b = this.ev(e.right)
        switch (e.op) {
          case '==': return bool(sameValue(a, b))
          case '!=': return bool(!sameValue(a, b))
          case '<': case '<=': case '>': case '>=': {
            const [x, y] = this.ordinals(a, b, e.op)
            return bool(e.op === '<' ? x < y : e.op === '<=' ? x <= y : e.op === '>' ? x > y : x >= y)
          }
          default: return arithmetic(e.op, a, b)
        }
      }
    }
    return fail('eval.type', 'unknown expression')
  }

  /** comparable positions: numbers as themselves, ordered-enum members by index */
  private ordinals(a: Value, b: Value, op: string): [number, number] {
    if (isNum(a) && isNum(b)) return [a.v, b.v]
    if (a.t === 'enum' && b.t === 'enum' && a.e === b.e) {
      const members = this.env.enumMembers(a.e) ?? []
      return [members.indexOf(a.v), members.indexOf(b.v)]
    }
    return fail('eval.type', `'${op}' cannot compare ${a.t} with ${b.t}`)
  }

  private call(e: Extract<Expr, { k: 'call' }>): Value {
    const { callee, args } = e
    if (callee === 'seen' || callee === 'count') {
      const a = args[0]
      if (args.length !== 1 || a.k !== 'name') return fail('eval.unresolved', `${callee}() takes one uid`)
      const n = this.env.count(a.name)
      return callee === 'seen' ? bool(n > 0) : int(n)
    }
    if (callee === 'random') {
      if (args.length === 0) return float(this.env.random())
      const lo = num(this.ev(args[0]), 'random')
      const hi = num(this.ev(args[1]), 'random')
      if (hi.v < lo.v) return fail('eval.bad_range', `random(${lo.v}, ${hi.v}): max is below min`)
      return int(lo.v + Math.floor(this.env.random() * (hi.v - lo.v + 1)))
    }
    const values = args.map(a => this.ev(a))
    return this.env.call(callee, values)
  }
}

/**
 * + - * / % on two values: the one definition, used by expressions and by
 * the set operators += -= *= /= (runtime.ts). Throws EvalFailure.
 */
export function arithmetic(op: '+' | '-' | '*' | '/' | '%', a: Value, b: Value): Value {
  if (op === '+' && a.t === 'string' && b.t === 'string') return str(a.v + b.v)
  const x = num(a, op)
  const y = num(b, op)
  const ints = x.t === 'int' && y.t === 'int'
  switch (op) {
    case '+': return ints ? int(x.v + y.v) : float(x.v + y.v)
    case '-': return ints ? int(x.v - y.v) : float(x.v - y.v)
    case '*': return ints ? int(x.v * y.v) : float(x.v * y.v)
    default:
      if (y.v === 0) return fail('eval.division_by_zero', `${op} by zero`)
      if (op === '/') return ints ? int(Math.trunc(x.v / y.v)) : float(x.v / y.v)
      return ints ? int(x.v % y.v) : float(x.v % y.v)
  }
}
