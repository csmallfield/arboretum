/*
 * lib/expr.ts — the BDF expression language: tokenizer, parser, evaluator.
 *
 * One grammar serves three surfaces, so the validator, autocomplete and the
 * playtest runtime can never disagree about what an expression means:
 *
 *   condition   an expression            flag.met and faction.guild >= 'Accepted'
 *   effect      statements (; or \n)     flag.met = true; gold -= 30
 *   text        template with {…} parts  {flag.met: Back again. | Welcome, {pc.Title}.}
 *
 * Grammar (lowest → highest precedence):
 *   ternary   c ? a : b
 *   or        a or b      (also ||)
 *   and       a and b     (also &&)
 *   not       not a       (also !)
 *   compare   == != < <= > >=
 *   add       + -
 *   mul       * / %
 *   unary     -a
 *   primary   number | 'string' | "string" | true | false | null
 *             | dotted.name | fn(args) | ( expr )
 *
 * Two deliberate leniencies, both matching files already in the wild:
 *   - a bare word that is not a known variable evaluates to its own name, so
 *     `temperament == aggressive` works like `temperament == 'aggressive'`
 *     (the validator flags it unless it is a member of the enum in play);
 *   - ordered comparison against an enum variable compares member positions,
 *     so `faction.guild >= 'Accepted'` follows the declared member order.
 *
 * This module is pure (no React, no store) so an engine port can mirror it.
 */

export class ExprError extends Error {
  pos: number
  constructor(message: string, pos: number) {
    super(message)
    this.name = 'ExprError'
    this.pos = pos
  }
}

/* ───────────────────────── tokens ───────────────────────── */

type TokType = 'num' | 'str' | 'ident' | 'op' | 'sep' | 'eof'
interface Tok { type: TokType; value: string; pos: number }

const TWO_CHAR_OPS = ['==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '%=']
const ONE_CHAR_OPS = '+-*/%<>=!?:(),'

function tokenize(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  let depth = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '\n' || c === ';') {
      // newlines inside parentheses are just whitespace
      if (c === ';' || depth === 0) out.push({ type: 'sep', value: c, pos: i })
      i++; continue
    }
    if (/\s/.test(c)) { i++; continue }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(?:\d+\.?\d*|\.\d+)/.exec(src.slice(i))!
      out.push({ type: 'num', value: m[0], pos: i }); i += m[0].length; continue
    }
    if (c === '\'' || c === '"') {
      let j = i + 1; let s = ''
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) { s += src[j + 1]; j += 2 } else { s += src[j]; j++ }
      }
      if (j >= src.length) throw new ExprError('unterminated string', i)
      out.push({ type: 'str', value: s, pos: i }); i = j + 1; continue
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*/.exec(src.slice(i))!
      out.push({ type: 'ident', value: m[0], pos: i }); i += m[0].length; continue
    }
    const two = src.slice(i, i + 2)
    if (TWO_CHAR_OPS.includes(two)) { out.push({ type: 'op', value: two, pos: i }); i += 2; continue }
    if (ONE_CHAR_OPS.includes(c)) {
      if (c === '(') depth++
      if (c === ')') depth = Math.max(0, depth - 1)
      out.push({ type: 'op', value: c, pos: i }); i++; continue
    }
    throw new ExprError(`unexpected character '${c}'`, i)
  }
  out.push({ type: 'eof', value: '', pos: src.length })
  return out
}

/* ───────────────────────── AST ───────────────────────── */

export type Expr =
  | { t: 'lit'; v: number | string | boolean | null; pos: number }
  | { t: 'ref'; name: string; pos: number }
  | { t: 'call'; name: string; args: Expr[]; pos: number }
  | { t: 'un'; op: 'not' | 'neg'; a: Expr; pos: number }
  | { t: 'bin'; op: string; a: Expr; b: Expr; pos: number }
  | { t: 'cond'; c: Expr; a: Expr; b: Expr; pos: number }

export type AssignOp = '=' | '+=' | '-=' | '*=' | '/=' | '%='
export type Stmt =
  | { t: 'assign'; target: string; op: AssignOp; value: Expr; pos: number }
  | { t: 'expr'; expr: Expr; pos: number }

const KEYWORDS: Record<string, true> = { and: true, or: true, not: true, true: true, false: true, null: true }

class Parser {
  private toks: Tok[]
  private i = 0
  constructor(toks: Tok[]) { this.toks = toks }
  peek(): Tok { return this.toks[this.i] }
  next(): Tok { return this.toks[this.i++] }
  atEnd(): boolean { return this.peek().type === 'eof' }
  private isOp(v: string): boolean { const t = this.peek(); return t.type === 'op' && t.value === v }
  private isWord(v: string): boolean { const t = this.peek(); return t.type === 'ident' && t.value === v }
  private eatOp(v: string): boolean { if (this.isOp(v)) { this.i++; return true } return false }
  private expectOp(v: string): void {
    if (!this.eatOp(v)) {
      const t = this.peek()
      throw new ExprError(`expected '${v}'${t.type === 'eof' ? ' before end' : ` but found '${t.value}'`}`, t.pos)
    }
  }

  expression(): Expr { return this.ternary() }

  private ternary(): Expr {
    const c = this.or()
    if (this.isOp('?')) {
      const pos = this.next().pos
      const a = this.ternary()
      this.expectOp(':')
      const b = this.ternary()
      return { t: 'cond', c, a, b, pos }
    }
    return c
  }
  private or(): Expr {
    let a = this.and()
    while (this.isWord('or') || this.isOp('||')) { const pos = this.next().pos; a = { t: 'bin', op: 'or', a, b: this.and(), pos } }
    return a
  }
  private and(): Expr {
    let a = this.not()
    while (this.isWord('and') || this.isOp('&&')) { const pos = this.next().pos; a = { t: 'bin', op: 'and', a, b: this.not(), pos } }
    return a
  }
  private not(): Expr {
    if (this.isWord('not') || this.isOp('!')) { const pos = this.next().pos; return { t: 'un', op: 'not', a: this.not(), pos } }
    return this.compare()
  }
  private compare(): Expr {
    let a = this.add()
    for (;;) {
      const t = this.peek()
      if (t.type === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(t.value)) {
        this.i++; a = { t: 'bin', op: t.value, a, b: this.add(), pos: t.pos }
      } else if (t.type === 'op' && t.value === '=') {
        throw new ExprError("'=' assigns; use '==' to compare", t.pos)
      } else return a
    }
  }
  private add(): Expr {
    let a = this.mul()
    for (;;) {
      const t = this.peek()
      if (t.type === 'op' && (t.value === '+' || t.value === '-')) { this.i++; a = { t: 'bin', op: t.value, a, b: this.mul(), pos: t.pos } }
      else return a
    }
  }
  private mul(): Expr {
    let a = this.unary()
    for (;;) {
      const t = this.peek()
      if (t.type === 'op' && (t.value === '*' || t.value === '/' || t.value === '%')) { this.i++; a = { t: 'bin', op: t.value, a, b: this.unary(), pos: t.pos } }
      else return a
    }
  }
  private unary(): Expr {
    if (this.isOp('-')) { const pos = this.next().pos; return { t: 'un', op: 'neg', a: this.unary(), pos } }
    if (this.isOp('+')) { this.i++; return this.unary() }
    return this.primary()
  }
  private primary(): Expr {
    const t = this.next()
    if (t.type === 'num') return { t: 'lit', v: Number(t.value), pos: t.pos }
    if (t.type === 'str') return { t: 'lit', v: t.value, pos: t.pos }
    if (t.type === 'ident') {
      if (t.value === 'true') return { t: 'lit', v: true, pos: t.pos }
      if (t.value === 'false') return { t: 'lit', v: false, pos: t.pos }
      if (t.value === 'null') return { t: 'lit', v: null, pos: t.pos }
      if (KEYWORDS[t.value]) throw new ExprError(`unexpected '${t.value}'`, t.pos)
      if (this.eatOp('(')) {
        const args: Expr[] = []
        if (!this.eatOp(')')) {
          do { args.push(this.expression()) } while (this.eatOp(','))
          this.expectOp(')')
        }
        return { t: 'call', name: t.value, args, pos: t.pos }
      }
      return { t: 'ref', name: t.value, pos: t.pos }
    }
    if (t.type === 'op' && t.value === '(') {
      const e = this.expression()
      this.expectOp(')')
      return e
    }
    if (t.type === 'eof') throw new ExprError('expression is incomplete', t.pos)
    throw new ExprError(`unexpected '${t.value === '\n' ? 'line break' : t.value}'`, t.pos)
  }

  /** statement := ['set'] name assignOp expr | expr */
  statement(): Stmt {
    const start = this.peek()
    if (start.type === 'ident') {
      let j = this.i
      // optional leading `set` keyword:  set flag.x = true
      if (start.value === 'set' && this.toks[j + 1]?.type === 'ident') j++
      const target = this.toks[j]
      const op = this.toks[j + 1]
      if (target.type === 'ident' && op?.type === 'op' && ['=', '+=', '-=', '*=', '/=', '%='].includes(op.value)) {
        if (KEYWORDS[target.value]) throw new ExprError(`cannot assign to '${target.value}'`, target.pos)
        this.i = j + 2
        return { t: 'assign', target: target.value, op: op.value as AssignOp, value: this.expression(), pos: target.pos }
      }
    }
    return { t: 'expr', expr: this.expression(), pos: start.pos }
  }
}

/** Parse a condition / computed expression. Throws ExprError. */
export function parseExpression(src: string): Expr {
  const toks = tokenize(src).filter(t => !(t.type === 'sep' && t.value === '\n'))
  const p = new Parser(toks)
  const e = p.expression()
  if (!p.atEnd()) {
    const t = p.peek()
    throw new ExprError(`unexpected '${t.value}' after expression`, t.pos)
  }
  return e
}

/** Parse an effect: statements separated by `;` or line breaks. Throws ExprError. */
export function parseEffect(src: string): Stmt[] {
  const p = new Parser(tokenize(src))
  const out: Stmt[] = []
  for (;;) {
    while (p.peek().type === 'sep') p.next()
    if (p.atEnd()) return out
    out.push(p.statement())
    const t = p.peek()
    if (t.type !== 'sep' && t.type !== 'eof') throw new ExprError(`unexpected '${t.value}' — separate statements with ';' or a new line`, t.pos)
  }
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: ExprError }
function attempt<T>(fn: () => T): ParseResult<T> {
  try { return { ok: true, value: fn() } }
  catch (e) { if (e instanceof ExprError) return { ok: false, error: e }; throw e }
}
export const tryParseExpression = (src: string) => attempt(() => parseExpression(src))
export const tryParseEffect = (src: string) => attempt(() => parseEffect(src))

/* ───────────────────────── text templates ───────────────────────── */

export type TextPart =
  | { t: 'text'; text: string }
  | { t: 'value'; expr: Expr; src: string }
  | { t: 'alt'; cond: Expr; src: string; a: TextPart[]; b: TextPart[] }
  | { t: 'error'; raw: string; error: ExprError }

/** Index of the matching `}` for the `{` at `open`, or -1. */
function matchBrace(s: string, open: number): number {
  let depth = 0
  for (let i = open; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue }
    if (s[i] === '{') depth++
    else if (s[i] === '}') { depth--; if (depth === 0) return i }
  }
  return -1
}

/** First index of `ch` at brace/paren depth 0, outside quotes; -1 if none.
 *  `skipTernary` ignores a ':' that closes a '?'. */
function topLevelIndex(s: string, ch: string, skipTernary = false): number {
  let brace = 0; let paren = 0; let q = 0; let quote = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '\\') { i++; continue }
    if (quote) { if (c === quote) quote = ''; continue }
    if (brace === 0 && (c === '\'' || c === '"') && ch === ':') { quote = c; continue }
    if (c === '{') brace++
    else if (c === '}') brace--
    else if (c === '(') paren++
    else if (c === ')') paren--
    else if (brace === 0 && paren === 0) {
      if (skipTernary && c === '?') q++
      else if (c === ch) { if (skipTernary && q > 0) q--; else return i }
    }
  }
  return -1
}

/**
 * Parse dialogue text into literal runs and `{…}` parts.
 *   {expr}            → the value, as text
 *   {cond: A | B}     → A when cond is true, else B (B optional; A and B may nest)
 * `\{` and `\}` are literal braces. An unbalanced `{` is literal text.
 */
export function parseTemplate(text: string): TextPart[] {
  const parts: TextPart[] = []
  let buf = ''
  const flush = () => { if (buf) { parts.push({ t: 'text', text: buf }); buf = '' } }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '\\' && (text[i + 1] === '{' || text[i + 1] === '}' || text[i + 1] === '|')) { buf += text[i + 1]; i++; continue }
    if (c !== '{') { buf += c; continue }
    const close = matchBrace(text, i)
    if (close < 0) { buf += c; continue }
    const inner = text.slice(i + 1, close)
    flush()
    const colon = topLevelIndex(inner, ':', true)
    if (colon < 0) {
      const r = tryParseExpression(inner)
      parts.push(r.ok ? { t: 'value', expr: r.value, src: inner.trim() } : { t: 'error', raw: text.slice(i, close + 1), error: r.error })
    } else {
      const condSrc = inner.slice(0, colon)
      const body = inner.slice(colon + 1)
      const bar = topLevelIndex(body, '|')
      const aSrc = (bar < 0 ? body : body.slice(0, bar)).trim()
      const bSrc = bar < 0 ? '' : body.slice(bar + 1).trim()
      const r = tryParseExpression(condSrc)
      parts.push(r.ok
        ? { t: 'alt', cond: r.value, src: condSrc.trim(), a: parseTemplate(aSrc), b: parseTemplate(bSrc) }
        : { t: 'error', raw: text.slice(i, close + 1), error: r.error })
    }
    i = close
  }
  flush()
  return parts
}

/* ───────────────────────── static analysis ───────────────────────── */

export function walk(e: Expr, visit: (n: Expr, parent: Expr | null) => void, parent: Expr | null = null): void {
  visit(e, parent)
  switch (e.t) {
    case 'call': for (const a of e.args) walk(a, visit, e); break
    case 'un': walk(e.a, visit, e); break
    case 'bin': walk(e.a, visit, e); walk(e.b, visit, e); break
    case 'cond': walk(e.c, visit, e); walk(e.a, visit, e); walk(e.b, visit, e); break
  }
}

export interface RefUse {
  name: string
  pos: number
  /** when the ref is one side of a comparison, the name on the other side (if
   *  that side is a ref) — lets a validator accept bare enum members */
  comparedWith?: string
}
export function collectRefs(e: Expr): RefUse[] {
  const out: RefUse[] = []
  walk(e, (n, parent) => {
    if (n.t !== 'ref') return
    let comparedWith: string | undefined
    if (parent?.t === 'bin' && ['==', '!=', '<', '<=', '>', '>='].includes(parent.op)) {
      const other = parent.a === n ? parent.b : parent.a
      if (other.t === 'ref') comparedWith = other.name
    }
    out.push({ name: n.name, pos: n.pos, comparedWith })
  })
  return out
}
export function collectCalls(e: Expr): { name: string; args: Expr[]; pos: number }[] {
  const out: { name: string; args: Expr[]; pos: number }[] = []
  walk(e, n => { if (n.t === 'call') out.push({ name: n.name, args: n.args, pos: n.pos }) })
  return out
}
export function templateExprs(parts: TextPart[]): Expr[] {
  const out: Expr[] = []
  for (const p of parts) {
    if (p.t === 'value') out.push(p.expr)
    else if (p.t === 'alt') { out.push(p.cond, ...templateExprs(p.a), ...templateExprs(p.b)) }
  }
  return out
}
export function templateErrors(parts: TextPart[]): { raw: string; error: ExprError }[] {
  const out: { raw: string; error: ExprError }[] = []
  for (const p of parts) {
    if (p.t === 'error') out.push({ raw: p.raw, error: p.error })
    else if (p.t === 'alt') out.push(...templateErrors(p.a), ...templateErrors(p.b))
  }
  return out
}

/* ───────────────────────── evaluation ───────────────────────── */

export type Value = number | string | boolean | null

export interface EvalEnv {
  /** variable lookup; return undefined for "no such name" */
  get(name: string): Value | undefined
  /** function call; throw ExprError-free Error for unknown functions */
  call(name: string, args: Value[]): Value
  /** enum member list for a variable, in declared order (for ordered compare) */
  enumMembers?(name: string): string[] | undefined
  /** notified when a bare unknown word is used as text */
  onBareWord?(name: string): void
}

export function truthy(v: Value | undefined): boolean {
  return !(v === false || v === null || v === undefined || v === 0 || v === '')
}

function looseEq(a: Value, b: Value): boolean {
  if (a === b) return true
  if (typeof a === 'number' && typeof b === 'string' && b.trim() !== '') return a === Number(b)
  if (typeof b === 'number' && typeof a === 'string' && a.trim() !== '') return b === Number(a)
  if (typeof a === 'boolean' && typeof b === 'string') return String(a) === b
  if (typeof b === 'boolean' && typeof a === 'string') return String(b) === a
  return false
}

function num(v: Value, pos: number, what: string): number {
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v)
  if (v === null) return 0
  throw new ExprError(`${what} needs a number, got '${String(v)}'`, pos)
}

export function evaluate(e: Expr, env: EvalEnv): Value {
  switch (e.t) {
    case 'lit': return e.v
    case 'ref': {
      const v = env.get(e.name)
      if (v !== undefined) return v
      env.onBareWord?.(e.name)
      return e.name
    }
    case 'call': return env.call(e.name, e.args.map(a => evaluate(a, env)))
    case 'un':
      return e.op === 'not' ? !truthy(evaluate(e.a, env)) : -num(evaluate(e.a, env), e.pos, 'negation')
    case 'cond': return truthy(evaluate(e.c, env)) ? evaluate(e.a, env) : evaluate(e.b, env)
    case 'bin': {
      if (e.op === 'and') { const a = evaluate(e.a, env); return truthy(a) ? evaluate(e.b, env) : a }
      if (e.op === 'or') { const a = evaluate(e.a, env); return truthy(a) ? a : evaluate(e.b, env) }
      const a = evaluate(e.a, env)
      const b = evaluate(e.b, env)
      switch (e.op) {
        case '==': return looseEq(a, b)
        case '!=': return !looseEq(a, b)
        case '<': case '<=': case '>': case '>=': {
          let x: number | string; let y: number | string
          const members = (e.a.t === 'ref' ? env.enumMembers?.(e.a.name) : undefined)
            ?? (e.b.t === 'ref' ? env.enumMembers?.(e.b.name) : undefined)
          const ia = members ? members.indexOf(String(a)) : -1
          const ib = members ? members.indexOf(String(b)) : -1
          if (members && ia >= 0 && ib >= 0) { x = ia; y = ib }
          else if (typeof a === 'string' && typeof b === 'string') { x = a; y = b }
          else { x = num(a, e.pos, `'${e.op}'`); y = num(b, e.pos, `'${e.op}'`) }
          return e.op === '<' ? x < y : e.op === '<=' ? x <= y : e.op === '>' ? x > y : x >= y
        }
        case '+':
          if (typeof a === 'string' || typeof b === 'string') return `${a ?? ''}${b ?? ''}`
          return num(a, e.pos, "'+'") + num(b, e.pos, "'+'")
        case '-': return num(a, e.pos, "'-'") - num(b, e.pos, "'-'")
        case '*': return num(a, e.pos, "'*'") * num(b, e.pos, "'*'")
        case '/': {
          const d = num(b, e.pos, "'/'")
          if (d === 0) throw new ExprError('division by zero', e.pos)
          return num(a, e.pos, "'/'") / d
        }
        case '%': {
          const d = num(b, e.pos, "'%'")
          if (d === 0) throw new ExprError('modulo by zero', e.pos)
          return num(a, e.pos, "'%'") % d
        }
      }
      throw new ExprError(`unknown operator '${e.op}'`, e.pos)
    }
  }
}

/** Apply one statement; `set` receives the final value for assignments. */
export function execute(stmt: Stmt, env: EvalEnv, set: (name: string, value: Value) => void): void {
  if (stmt.t === 'expr') { evaluate(stmt.expr, env); return }
  const rhs = evaluate(stmt.value, env)
  if (stmt.op === '=') { set(stmt.target, rhs); return }
  const cur = env.get(stmt.target) ?? 0
  const op = stmt.op[0]
  const bin: Expr = { t: 'bin', op, a: { t: 'lit', v: cur, pos: stmt.pos }, b: { t: 'lit', v: rhs, pos: stmt.pos }, pos: stmt.pos }
  set(stmt.target, evaluate(bin, env))
}

export function renderTemplate(parts: TextPart[], env: EvalEnv): string {
  let out = ''
  for (const p of parts) {
    if (p.t === 'text') out += p.text
    else if (p.t === 'error') out += p.raw
    else if (p.t === 'value') { const v = evaluate(p.expr, env); out += v === null ? '' : String(v) }
    else out += renderTemplate(truthy(evaluate(p.cond, env)) ? p.a : p.b, env)
  }
  return out
}
