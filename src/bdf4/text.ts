/*
 * bdf4/text.ts — player-visible text (§9.2): prose, {expression}
 * substitutions and the ICU MessageFormat plural/select subset.
 *
 *   Hello, {pc.name}.
 *   That's {price_of(lantern) - discount} coins.
 *   You have {coins * 2, plural, =0 {no coins} one {# coin} other {# coins}}.
 *   {world.weather, select, rain {Wet out.} storm {Wild out.} other {Fine out.}}
 *
 * - A placeholder holds a full expression (expr.ts), split from the plural
 *   or select form at the first top-level comma — one outside parentheses
 *   and string literals — and ended by the first top-level `}`. Names
 *   resolve like any expression's (scope.ts); any type prints.
 * - plural takes a number; keys are =N exact matches or the CLDR categories
 *   zero one two few many other; `#` inside a plural case is the number.
 * - select takes an enum (keys must be members) or a string; `other` is
 *   required in both forms.
 * - Cases nest. Escapes are backslashes: \{ \} \# \\ are literal; any other
 *   backslash is literal too. (ICU's apostrophe quoting is not used: it
 *   fights with ordinary prose like "don't".)
 *
 * parseText() is syntax only; checkText() adds name and type checks.
 */

import type { DiagnosticCode, LocalDiag, Span } from './diagnostics'
import { parseExpr, type Expr } from './expr'
import { IDENT_SOURCE } from './names'
import { isNumeric, tyName, type Scope, type Ty } from './scope'
import { checkParsed, type CheckResult } from './typecheck'

/** A placeholder's expression: the parsed AST (spans relative to `src`), its source, and where `src` starts in the text. */
export interface TextExpr { expr: Expr; src: string; at: number }

export type TextPart =
  | { k: 'literal'; text: string; span: Span }
  | ({ k: 'value'; span: Span } & TextExpr)
  /** `#` inside a plural case */
  | { k: 'number'; span: Span }
  | ({ k: 'plural' | 'select'; cases: TextCase[]; span: Span } & TextExpr)

export interface TextCase { key: string; keySpan: Span; parts: TextPart[] }

export const PLURAL_CATEGORIES: readonly string[] = ['zero', 'one', 'two', 'few', 'many', 'other']
const ESCAPABLE = '{}#\\'

const NAME_RE = new RegExp(`${IDENT_SOURCE}`, 'y')
const KEY_RE = new RegExp(`=\\d+|${IDENT_SOURCE}`, 'y')

class TextFail {
  readonly diag: LocalDiag
  constructor(code: DiagnosticCode, message: string, start: number, end: number) {
    this.diag = { code, message, span: { start, end } }
  }
}

/**
 * The end of a placeholder's expression starting at `from`: the index of the first `,` or `}`
 * outside parentheses and single-quoted strings (with their \\' and \\\\ escapes), or -1 at the end of the text.
 */
function expressionEnd(src: string, from: number): number {
  let depth = 0
  for (let i = from; i < src.length; i++) {
    const c = src[i]
    if (c === "'") {
      for (i++; i < src.length && src[i] !== "'"; i++) if (src[i] === '\\') i++
      continue
    }
    if (c === '(') depth++
    else if (c === ')') depth = Math.max(0, depth - 1)
    else if (depth === 0 && (c === ',' || c === '}')) return i
  }
  return -1
}

export interface TextParseResult { parts: TextPart[]; diagnostics: LocalDiag[] }

export function parseText(src: string): TextParseResult {
  let i = 0

  const ws = () => { while (i < src.length && /\s/.test(src[i])) i++ }

  /** parts up to (not including) a closing `}` at this level, or the end */
  const parts = (inPlural: boolean, nested: boolean): TextPart[] => {
    const out: TextPart[] = []
    let buf = ''
    let bufStart = i
    const flush = () => { if (buf) out.push({ k: 'literal', text: buf, span: { start: bufStart, end: i } }); buf = '' }
    while (i < src.length) {
      const c = src[i]
      if (c === '\\' && ESCAPABLE.includes(src[i + 1] ?? '')) {
        if (!buf) bufStart = i
        buf += src[i + 1]; i += 2; continue
      }
      if (c === '}') {
        if (nested) break
        throw new TextFail('text.unbalanced', "unmatched '}' (write \\} for a literal brace)", i, i + 1)
      }
      if (c === '{') { flush(); out.push(placeholder(inPlural)); bufStart = i; continue }
      if (c === '#' && inPlural) { flush(); out.push({ k: 'number', span: { start: i, end: i + 1 } }); i++; bufStart = i; continue }
      if (!buf) bufStart = i
      buf += c; i++
    }
    flush()
    return out
  }

  const placeholder = (inPlural: boolean): TextPart => {
    const open = i
    const unclosed = () => new TextFail('text.unbalanced', "unmatched '{' (write \\{ for a literal brace)", open, src.length)
    i++
    const stop = expressionEnd(src, i)
    if (stop < 0) throw unclosed()
    const exprSrc = src.slice(i, stop)
    if (exprSrc.trim() === '') throw new TextFail('text.syntax', 'a placeholder needs an expression', open, stop + 1)
    const parsed = parseExpr(exprSrc)
    if (!parsed.ok) {
      const span = parsed.error.span ?? { start: 0, end: exprSrc.length }
      throw new TextFail(parsed.error.code, parsed.error.message, i + span.start, i + span.end)
    }
    const te: TextExpr = { expr: parsed.expr, src: exprSrc, at: i }
    i = stop
    if (src[i] === '}') { i++; return { k: 'value', ...te, span: { start: open, end: i } } }
    i++ // the comma
    ws()
    const fmtStart = i
    NAME_RE.lastIndex = i
    const fm = NAME_RE.exec(src)
    const form = fm?.[0]
    if (form !== 'plural' && form !== 'select') {
      if (i >= src.length) throw unclosed()
      throw new TextFail('text.syntax', 'only the plural and select forms are supported', fmtStart, fmtStart + (form?.length ?? 1))
    }
    i += form.length
    ws()
    if (i >= src.length) throw unclosed()
    if (src[i] !== ',') throw new TextFail('text.syntax', `expected ',' after "${form}"`, i, i + 1)
    i++
    const cases: TextCase[] = []
    for (;;) {
      ws()
      if (i >= src.length) throw unclosed()
      if (src[i] === '}') { i++; break }
      KEY_RE.lastIndex = i
      const km = KEY_RE.exec(src)
      if (!km) throw new TextFail('text.syntax', `expected a ${form} case key`, i, i + 1)
      const key = km[0]
      const keySpan = { start: i, end: i + key.length }
      if (form === 'plural' && !key.startsWith('=') && !PLURAL_CATEGORIES.includes(key)) {
        throw new TextFail('text.syntax', `"${key}" is not a plural category (=N, ${PLURAL_CATEGORIES.join(', ')})`, keySpan.start, keySpan.end)
      }
      if (form === 'select' && key.startsWith('=')) throw new TextFail('text.syntax', 'select keys cannot be =N', keySpan.start, keySpan.end)
      if (cases.some(c => c.key === key)) throw new TextFail('text.syntax', `case "${key}" appears twice`, keySpan.start, keySpan.end)
      i += key.length
      ws()
      if (i >= src.length) throw unclosed()
      if (src[i] !== '{') throw new TextFail('text.syntax', `expected '{' after case "${key}"`, i, i + 1)
      i++
      const body = parts(inPlural || form === 'plural', true)
      if (i >= src.length) throw unclosed()
      i++ // the case's closing brace
      cases.push({ key, keySpan, parts: body })
    }
    if (!cases.some(c => c.key === 'other')) throw new TextFail('text.missing_other', `${form} needs an "other" case`, open, i)
    return { k: form, ...te, cases, span: { start: open, end: i } }
  }

  try {
    return { parts: parts(false, false), diagnostics: [] }
  } catch (e) {
    if (!(e instanceof TextFail)) throw e
    return { parts: [{ k: 'literal', text: src, span: { start: 0, end: src.length } }], diagnostics: [e.diag] }
  }
}

export type ExprPart = Extract<TextPart, { k: 'value' | 'plural' | 'select' }>

/** Visit every placeholder that holds an expression (value, plural, select), depth first. */
export function forEachTextExpr(parts: readonly TextPart[], visit: (part: ExprPart) => void): void {
  for (const p of parts) {
    if (p.k === 'value') visit(p)
    else if (p.k === 'plural' || p.k === 'select') {
      visit(p)
      for (const c of p.cases) forEachTextExpr(c.parts, visit)
    }
  }
}

/** A placeholder expression's span within the whole text. */
export const exprSpan = (p: TextExpr): Span => ({ start: p.at, end: p.at + p.src.length })

export interface TextCheckResult extends TextParseResult {
  /** each placeholder's type check (names, types), keyed by the part */
  checks: Map<TextPart, CheckResult>
}

/** Parse a text and type-check every placeholder: any type prints; plural needs a number; select an enum or a string. */
export function checkText(src: string, scope: Scope): TextCheckResult {
  const parsed = parseText(src)
  const diagnostics = [...parsed.diagnostics]
  const checks = new Map<TextPart, CheckResult>()
  forEachTextExpr(parsed.parts, part => {
    const r = checkParsed(part.expr, scope)
    checks.set(part, r)
    const shift = (s: Span | undefined): Span => (s ? { start: s.start + part.at, end: s.end + part.at } : exprSpan(part))
    for (const d of r.diagnostics) diagnostics.push({ ...d, span: shift(d.span) })
    const t: Ty = r.type
    const span = exprSpan(part)
    if (t.k === 'unknown' || part.k === 'value') return
    if (part.k === 'plural' && !isNumeric(t)) {
      diagnostics.push({ code: 'text.plural_not_numeric', message: `plural needs a number; "${part.src.trim()}" is ${tyName(t)}`, span })
    }
    if (part.k === 'select') {
      if (t.k === 'enum') {
        const members = scope.schema.enums.get(t.name)?.decl.members ?? []
        for (const c of part.cases) {
          if (c.key !== 'other' && !members.includes(c.key)) {
            diagnostics.push({ code: 'text.unknown_select_key', message: `"${c.key}" is not a member of ${t.name}`, span: c.keySpan })
          }
        }
      } else if (t.k !== 'string') {
        diagnostics.push({ code: 'text.select_bad_type', message: `select needs an enum or a string; "${part.src.trim()}" is ${tyName(t)}`, span })
      }
    }
  })
  return { parts: parsed.parts, diagnostics, checks }
}
