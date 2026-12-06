/*
 * bdf4/expr.ts — the §9.1 expression language: tokenizer and parser.
 *
 * Grammar, lowest to highest precedence:
 *
 *   cond      or ( '?' cond ':' cond )?
 *   or        and ( 'or' and )*
 *   and       not ( 'and' not )*
 *   not       'not' not | compare
 *   compare   add ( ( == != < <= > >= ) add )?      — comparisons do not chain
 *   add       mul ( ( + - ) mul )*
 *   mul       unary ( ( * / % ) unary )*
 *   unary     '-' unary | primary
 *   primary   number | 'string' | true | false | name | name '(' args ')' | '(' cond ')'
 *
 * Names are dotted identifiers (flag.met, piper.rep, Stage.active, and uid
 * tokens like l_9b4t6y1r8e inside seen()); what a name means is decided by
 * the type checker, not here. Strings use single quotes with \' and \\ as
 * the only escapes, so expressions sit inside JSON strings without escaping.
 *
 * Strict by design: assignment operators (= += …) are reported as
 * expr.assignment, and the 0.3 spellings && || ! and double-quoted strings
 * are syntax errors with a hint — one way to write each thing.
 *
 * Every AST node carries its source span. The AST holds only syntax; the
 * checker returns name resolutions alongside it, so an evaluator or compiler
 * can be added later without changing these types.
 */

import type { LocalDiag, Span } from './diagnostics'
import { IDENT_SOURCE } from './names'

export type BinaryOp = 'or' | 'and' | '==' | '!=' | '<' | '<=' | '>' | '>=' | '+' | '-' | '*' | '/' | '%'

export type Expr =
  | { k: 'number'; value: number; int: boolean; span: Span }
  | { k: 'string'; value: string; span: Span }
  | { k: 'bool'; value: boolean; span: Span }
  | { k: 'name'; name: string; span: Span }
  | { k: 'call'; callee: string; calleeSpan: Span; args: Expr[]; span: Span }
  | { k: 'unary'; op: 'not' | 'neg'; operand: Expr; span: Span }
  | { k: 'binary'; op: BinaryOp; left: Expr; right: Expr; span: Span }
  | { k: 'cond'; test: Expr; then: Expr; else: Expr; span: Span }

export type ParseResult = { ok: true; expr: Expr } | { ok: false; error: LocalDiag }

export const COMPARISON_OPS: readonly BinaryOp[] = ['==', '!=', '<', '<=', '>', '>=']
export const ORDERING_OPS: readonly BinaryOp[] = ['<', '<=', '>', '>=']

// ───────────────────────── tokens ─────────────────────────

type Tok =
  | { t: 'num'; v: string; start: number; end: number }
  | { t: 'str'; v: string; start: number; end: number }
  | { t: 'name'; v: string; start: number; end: number }
  | { t: 'op'; v: string; start: number; end: number }
  | { t: 'eof'; v: ''; start: number; end: number }

class SyntaxFail {
  readonly diag: LocalDiag
  constructor(code: 'expr.syntax' | 'expr.assignment', message: string, start: number, end: number) {
    this.diag = { code, message, span: { start, end } }
  }
}

const NAME_RE = new RegExp(`${IDENT_SOURCE}(?:\\.${IDENT_SOURCE})*`, 'y')
const NUM_RE = /\d+(?:\.\d+)?/y
const OPS = ['==', '!=', '<=', '>=', '<', '>', '+', '-', '*', '/', '%', '?', ':', '(', ')', ',']
const ASSIGN_OPS = ['+=', '-=', '*=', '/=', '%=', '=']

function tokenize(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue }
    if (c >= '0' && c <= '9') {
      NUM_RE.lastIndex = i
      const m = NUM_RE.exec(src)!
      const end = i + m[0].length
      if (src[end] === '.' || /[A-Za-z_]/.test(src[end] ?? '')) throw new SyntaxFail('expr.syntax', `malformed number`, i, end + 1)
      out.push({ t: 'num', v: m[0], start: i, end }); i = end; continue
    }
    if (c === "'") {
      let j = i + 1
      let s = ''
      for (;;) {
        if (j >= src.length) throw new SyntaxFail('expr.syntax', 'unterminated string', i, src.length)
        const d = src[j]
        if (d === "'") break
        if (d === '\\') {
          const e = src[j + 1]
          if (e !== "'" && e !== '\\') throw new SyntaxFail('expr.syntax', "only \\' and \\\\ may be escaped in a string", j, j + 2)
          s += e; j += 2; continue
        }
        s += d; j++
      }
      out.push({ t: 'str', v: s, start: i, end: j + 1 }); i = j + 1; continue
    }
    if (c === '"') throw new SyntaxFail('expr.syntax', "strings use single quotes: 'text'", i, i + 1)
    NAME_RE.lastIndex = i
    const nm = NAME_RE.exec(src)
    if (nm) {
      const end = i + nm[0].length
      if (src[end] === '.') throw new SyntaxFail('expr.syntax', 'a name cannot end with "."', i, end + 1)
      out.push({ t: 'name', v: nm[0], start: i, end }); i = end; continue
    }
    const two = src.slice(i, i + 2)
    if (two === '&&') throw new SyntaxFail('expr.syntax', "use 'and' instead of '&&'", i, i + 2)
    if (two === '||') throw new SyntaxFail('expr.syntax', "use 'or' instead of '||'", i, i + 2)
    const op = OPS.find(o => src.startsWith(o, i))
    const assign = ASSIGN_OPS.find(o => src.startsWith(o, i))
    if (assign && (!op || assign.length > op.length)) {
      throw new SyntaxFail('expr.assignment', `'${assign}' assigns; expressions cannot assign (use '==' to compare, or a set action)`, i, i + assign.length)
    }
    if (op) { out.push({ t: 'op', v: op, start: i, end: i + op.length }); i += op.length; continue }
    if (c === '!') throw new SyntaxFail('expr.syntax', "use 'not' instead of '!'", i, i + 1)
    throw new SyntaxFail('expr.syntax', `unexpected character '${c}'`, i, i + 1)
  }
  out.push({ t: 'eof', v: '', start: src.length, end: src.length })
  return out
}

// ───────────────────────── parser ─────────────────────────

class Parser {
  private readonly toks: Tok[]
  private i = 0
  constructor(toks: Tok[]) { this.toks = toks }

  private peek(): Tok { return this.toks[this.i] }
  private isOp(v: string): boolean { const t = this.peek(); return t.t === 'op' && t.v === v }
  private isWord(v: string): boolean { const t = this.peek(); return t.t === 'name' && t.v === v }
  private fail(t: Tok, message?: string): never {
    throw new SyntaxFail('expr.syntax', message ?? (t.t === 'eof' ? 'expression is incomplete' : `unexpected '${t.v}'`), t.start, Math.max(t.end, t.start + 1))
  }
  private expectOp(v: string): Tok {
    const t = this.peek()
    if (t.t === 'op' && t.v === v) { this.i++; return t }
    return this.fail(t, `expected '${v}'${t.t === 'eof' ? ' before the end' : ` but found '${t.v}'`}`)
  }

  parseAll(): Expr {
    const e = this.cond()
    const t = this.peek()
    if (t.t !== 'eof') this.fail(t, `unexpected '${t.v}' after the expression`)
    return e
  }

  private cond(): Expr {
    const test = this.or()
    if (!this.isOp('?')) return test
    this.i++
    const then = this.cond()
    this.expectOp(':')
    const els = this.cond()
    return { k: 'cond', test, then, else: els, span: { start: test.span.start, end: els.span.end } }
  }

  private or(): Expr {
    let left = this.and()
    while (this.isWord('or')) { this.i++; const right = this.and(); left = bin('or', left, right) }
    return left
  }

  private and(): Expr {
    let left = this.not()
    while (this.isWord('and')) { this.i++; const right = this.not(); left = bin('and', left, right) }
    return left
  }

  private not(): Expr {
    if (this.isWord('not')) {
      const t = this.toks[this.i++]
      const operand = this.not()
      return { k: 'unary', op: 'not', operand, span: { start: t.start, end: operand.span.end } }
    }
    return this.compare()
  }

  private compare(): Expr {
    const left = this.add()
    const t = this.peek()
    if (t.t === 'op' && (COMPARISON_OPS as readonly string[]).includes(t.v)) {
      this.i++
      const right = this.add()
      const n = this.peek()
      if (n.t === 'op' && (COMPARISON_OPS as readonly string[]).includes(n.v)) this.fail(n, 'comparisons do not chain; combine them with and')
      return bin(t.v as BinaryOp, left, right)
    }
    return left
  }

  private add(): Expr {
    let left = this.mul()
    for (;;) {
      const t = this.peek()
      if (t.t === 'op' && (t.v === '+' || t.v === '-')) { this.i++; left = bin(t.v, left, this.mul()) } else return left
    }
  }

  private mul(): Expr {
    let left = this.unary()
    for (;;) {
      const t = this.peek()
      if (t.t === 'op' && (t.v === '*' || t.v === '/' || t.v === '%')) { this.i++; left = bin(t.v, left, this.unary()) } else return left
    }
  }

  private unary(): Expr {
    if (this.isOp('-')) {
      const t = this.toks[this.i++]
      const operand = this.unary()
      return { k: 'unary', op: 'neg', operand, span: { start: t.start, end: operand.span.end } }
    }
    return this.primary()
  }

  private primary(): Expr {
    const t = this.peek()
    const span = { start: t.start, end: t.end }
    if (t.t === 'num') { this.i++; return { k: 'number', value: Number(t.v), int: !t.v.includes('.'), span } }
    if (t.t === 'str') { this.i++; return { k: 'string', value: t.v, span } }
    if (t.t === 'name') {
      if (t.v === 'true' || t.v === 'false') { this.i++; return { k: 'bool', value: t.v === 'true', span } }
      if (t.v === 'and' || t.v === 'or' || t.v === 'not') this.fail(t)
      this.i++
      if (this.isOp('(')) {
        this.i++
        const args: Expr[] = []
        if (!this.isOp(')')) {
          for (;;) {
            args.push(this.cond())
            if (this.isOp(',')) { this.i++; continue }
            break
          }
        }
        const close = this.expectOp(')')
        return { k: 'call', callee: t.v, calleeSpan: span, args, span: { start: t.start, end: close.end } }
      }
      return { k: 'name', name: t.v, span }
    }
    if (t.t === 'op' && t.v === '(') {
      this.i++
      const e = this.cond()
      this.expectOp(')')
      return e
    }
    return this.fail(t)
  }
}

function bin(op: BinaryOp, left: Expr, right: Expr): Expr {
  return { k: 'binary', op, left, right, span: { start: left.span.start, end: right.span.end } }
}

/** Parse an expression. Never throws; a syntax problem is returned as a LocalDiag. */
export function parseExpr(src: string): ParseResult {
  try {
    return { ok: true, expr: new Parser(tokenize(src)).parseAll() }
  } catch (e) {
    if (e instanceof SyntaxFail) return { ok: false, error: e.diag }
    throw e
  }
}

/** Visit every node of an expression, parents before children. */
export function walkExpr(e: Expr, visit: (n: Expr) => void): void {
  visit(e)
  switch (e.k) {
    case 'call': e.args.forEach(a => walkExpr(a, visit)); break
    case 'unary': walkExpr(e.operand, visit); break
    case 'binary': walkExpr(e.left, visit); walkExpr(e.right, visit); break
    case 'cond': walkExpr(e.test, visit); walkExpr(e.then, visit); walkExpr(e.else, visit); break
  }
}
