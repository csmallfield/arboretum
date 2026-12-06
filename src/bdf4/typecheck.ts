/*
 * bdf4/typecheck.ts — the strict type checker for expressions (§9.1).
 *
 * Given an expression and a Scope it returns the expression's type, the
 * diagnostics, and how every name and call resolved. Rules:
 *
 *   - every name must resolve (scope.ts); there are no bare words;
 *   - int and float are both numeric and mix freely (the result is float if
 *     either side is); int widens to float on assignment; nothing else coerces;
 *   - + adds numbers or concatenates two strings; - * / % need numbers;
 *     int / int and int % int stay int (truncating toward zero);
 *   - == and != need comparable types: two numbers, or two values of the same
 *     type (bool, string, the same enum, the same entity type);
 *   - < <= > >= need two numbers or two members of the same ordered enum;
 *   - and, or, not, and the test of ?: need bool; the branches of ?: must
 *     have the same type (or both be numeric);
 *   - builtins: seen(uid) → bool and count(uid) → int, taking a line or node
 *     uid token; random() → float; random(min, max) → int with int bounds;
 *   - declared functions and rules take their args positionally, in
 *     declaration order, and are checked against the signature (ref:T args
 *     accept any entity reference of entity type T: an entity id, a role,
 *     partner, pc). Functions and rules share one namespace.
 *
 * Once a sub-expression is broken its type is `unknown`, which satisfies
 * every rule, so one mistake yields one diagnostic.
 */

import type { LocalDiag } from './diagnostics'
import { COMPARISON_OPS, parseExpr, type Expr } from './expr'
import { isNumeric, resolveName, resolutionType, sameTy, T, tyName, tyOf, assignable, type Resolution, type Scope, type Ty } from './scope'
import { isUid } from './uid'
import { INT_MAX } from './value'

export interface CheckResult {
  /** absent when the expression does not parse */
  expr?: Expr
  type: Ty
  diagnostics: LocalDiag[]
  /** how each name node resolved (keyed by the AST node) */
  names: Map<Expr, Resolution>
  /** the static type of every sub-expression (keyed by the AST node); what the compiler (compile.ts) bakes into operators */
  types: Map<Expr, Ty>
}

export function checkExpr(src: string, scope: Scope): CheckResult {
  const parsed = parseExpr(src)
  if (!parsed.ok) return { type: T.unknown, diagnostics: [parsed.error], names: new Map(), types: new Map() }
  return checkParsed(parsed.expr, scope)
}

/** Type-check an already parsed expression (text placeholders are parsed by text.ts). */
export function checkParsed(expr: Expr, scope: Scope): CheckResult {
  const c = new Checker(scope)
  const type = c.check(expr)
  return { expr, type, diagnostics: c.diags, names: c.names, types: c.types }
}

class Checker {
  readonly diags: LocalDiag[] = []
  readonly names = new Map<Expr, Resolution>()
  readonly types = new Map<Expr, Ty>()
  private readonly scope: Scope
  constructor(scope: Scope) { this.scope = scope }

  private report(code: LocalDiag['code'], message: string, e: Expr): Ty {
    this.diags.push({ code, message, span: e.span })
    return T.unknown
  }

  check(e: Expr): Ty {
    const t = this.typeOf(e)
    this.types.set(e, t)
    return t
  }

  private typeOf(e: Expr): Ty {
    switch (e.k) {
      case 'number':
        // the value range (§10.6): an int literal within ±(2^53 − 1), a finite float
        if (e.int ? !(Math.abs(e.value) <= INT_MAX) : !Number.isFinite(e.value)) {
          this.diags.push({ code: 'literal.out_of_range', message: `${e.int ? 'an int literal is outside ±(2^53 − 1)' : 'a number literal is not finite'}`, span: e.span })
        }
        return e.int ? T.int : T.float
      case 'string': return T.string
      case 'bool': return T.bool
      case 'name': {
        const r = resolveName(e.name, this.scope)
        this.names.set(e, r)
        if (r.k === 'error') { this.diags.push({ ...r.diag, span: e.span }); return T.unknown }
        return resolutionType(r)
      }
      case 'call': return this.call(e)
      case 'unary': {
        const t = this.check(e.operand)
        if (t.k === 'unknown') return t
        if (e.op === 'not') return t.k === 'bool' ? T.bool : this.report('type.mismatch', `'not' needs bool, found ${tyName(t)}`, e)
        return isNumeric(t) ? t : this.report('type.mismatch', `'-' needs a number, found ${tyName(t)}`, e)
      }
      case 'cond': {
        const test = this.check(e.test)
        const a = this.check(e.then)
        const b = this.check(e.else)
        if (test.k !== 'unknown' && test.k !== 'bool') this.report('type.mismatch', `the test of '?:' must be bool, found ${tyName(test)}`, e.test)
        if (a.k === 'unknown' || b.k === 'unknown') return T.unknown
        if (isNumeric(a) && isNumeric(b)) return a.k === 'float' || b.k === 'float' ? T.float : T.int
        if (sameTy(a, b)) return a
        return this.report('type.mismatch', `the branches of '?:' differ: ${tyName(a)} and ${tyName(b)}`, e)
      }
      case 'binary': {
        const a = this.check(e.left)
        const b = this.check(e.right)
        if (a.k === 'unknown' || b.k === 'unknown') return (COMPARISON_OPS.includes(e.op) || e.op === 'and' || e.op === 'or') ? T.bool : T.unknown
        const pair = `${tyName(a)} ${e.op} ${tyName(b)}`
        switch (e.op) {
          case 'and': case 'or':
            return a.k === 'bool' && b.k === 'bool' ? T.bool : this.report('type.mismatch', `'${e.op}' needs bool on both sides: ${pair}`, e)
          case '==': case '!=':
            if ((isNumeric(a) && isNumeric(b)) || sameTy(a, b)) return T.bool
            this.report('type.mismatch', `cannot compare ${tyName(a)} with ${tyName(b)}`, e)
            return T.bool
          case '<': case '<=': case '>': case '>=':
            if (isNumeric(a) && isNumeric(b)) return T.bool
            if (a.k === 'enum' && sameTy(a, b)) {
              if (this.scope.schema.enums.get(a.name)?.decl.ordered) return T.bool
              this.report('type.unordered_compare', `enum ${a.name} is not ordered, so '${e.op}' cannot compare its members`, e)
              return T.bool
            }
            if (sameTy(a, b)) this.report('type.unordered_compare', `'${e.op}' needs numbers or an ordered enum, found ${tyName(a)}`, e)
            else this.report('type.mismatch', `cannot compare ${tyName(a)} with ${tyName(b)}`, e)
            return T.bool
          case '+':
            if (a.k === 'string' && b.k === 'string') return T.string
            if (isNumeric(a) && isNumeric(b)) return a.k === 'float' || b.k === 'float' ? T.float : T.int
            return this.report('type.mismatch', `'+' needs two numbers or two strings: ${pair}`, e)
          default:
            if (isNumeric(a) && isNumeric(b)) return a.k === 'float' || b.k === 'float' ? T.float : T.int
            return this.report('type.mismatch', `'${e.op}' needs numbers: ${pair}`, e)
        }
      }
    }
  }

  private call(e: Extract<Expr, { k: 'call' }>): Ty {
    const { callee, args } = e
    if (callee === 'seen' || callee === 'count') {
      if (args.length !== 1) { this.checkAll(args); return this.report('type.arity', `${callee}() takes one line or node uid`, e) }
      const a = args[0]
      if (a.k !== 'name' || !(isUid(a.name, 'l') || isUid(a.name, 'n'))) return this.report('type.mismatch', `${callee}() takes a line or node uid, like ${callee}(l_9b4t6y1r8e)`, a)
      if (this.scope.hasUid && !this.scope.hasUid(a.name)) this.report('ref.unknown_uid', `no line or node has uid ${a.name}`, a)
      // per-partner memory is read with the partner current here, so there must be one, of the owner's type
      const owner = this.scope.uidOwner?.(a.name)
      if (owner?.memory === 'per_partner') {
        if (this.scope.partner === null) this.report('memory.needs_partner', `${a.name} is remembered per partner, and no partner is declared here`, a)
        else if (owner.partner !== null && owner.partner !== this.scope.partner) this.report('partner.mismatch', `${a.name} is remembered per ${owner.partner} partner; the partner here is a ${this.scope.partner}`, a)
      }
      return callee === 'seen' ? T.bool : T.int
    }
    if (callee === 'random') {
      const ts = this.checkAll(args)
      if (args.length === 0) return T.float
      if (args.length !== 2) return this.report('type.arity', 'random() takes no arguments, or (min, max)', e)
      ts.forEach((t, i) => { if (t.k !== 'unknown' && t.k !== 'int') this.report('type.mismatch', `random(min, max) bounds must be int, found ${tyName(t)}`, args[i]) })
      return T.int
    }
    // a declared (game) function, else a rule: one namespace, a clash is reported where they are declared
    const fn = this.scope.schema.functions.get(callee)?.decl
    const rule = fn ? undefined : this.scope.schema.rules.get(callee)?.decl
    if (!fn && !rule) {
      this.checkAll(args)
      this.diags.push({ code: 'ref.unknown_function', message: `unknown function or rule "${callee}"`, span: e.calleeSpan })
      return T.unknown
    }
    const sig = fn ? { args: fn.args, returns: fn.returns } : { args: rule!.params, returns: rule!.returns }
    const params = (sig.args ?? []).map(a => [a.name, a.type] as const)
    const ts = this.checkAll(args)
    const ret = tyOf(sig.returns, this.scope.schema)
    if (args.length !== params.length) {
      this.report('type.arity', `${callee}() takes ${params.length} argument${params.length === 1 ? '' : 's'} (${params.map(p => p[0]).join(', ')}), found ${args.length}`, e)
      return ret
    }
    params.forEach(([pname, ptype], i) => {
      const want = tyOf(ptype, this.scope.schema)
      if (!assignable(want, ts[i])) this.report('type.mismatch', `${callee}() argument "${pname}" must be ${tyName(want)}, found ${tyName(ts[i])}`, args[i])
    })
    return ret
  }

  private checkAll(args: Expr[]): Ty[] { return args.map(a => this.check(a)) }
}
