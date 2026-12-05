/*
 * bdf4/text.ts — player-visible text (§9.2): prose, {name} substitutions and
 * the ICU MessageFormat plural/select subset.
 *
 *   Hello, {pc.name}.
 *   You have {coins, plural, =0 {no coins} one {# coin} other {# coins}}.
 *   {world.weather, select, rain {Wet out.} storm {Wild out.} other {Fine out.}}
 *
 * - A placeholder holds a name only, resolved like any expression name
 *   (scope.ts); any type prints.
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

import type { LocalDiag, Span } from './diagnostics'
import { IDENT_SOURCE } from './names'
import { isNumeric, resolveName, resolutionType, tyName, type Resolution, type Scope } from './scope'

export type TextPart =
  | { k: 'literal'; text: string; span: Span }
  | { k: 'value'; name: string; span: Span }
  /** `#` inside a plural case */
  | { k: 'number'; span: Span }
  | { k: 'plural' | 'select'; name: string; nameSpan: Span; cases: TextCase[]; span: Span }

export interface TextCase { key: string; keySpan: Span; parts: TextPart[] }

export const PLURAL_CATEGORIES: readonly string[] = ['zero', 'one', 'two', 'few', 'many', 'other']
const ESCAPABLE = '{}#\\'

const NAME_RE = new RegExp(`${IDENT_SOURCE}(?:\\.${IDENT_SOURCE})*`, 'y')
const KEY_RE = new RegExp(`=\\d+|${IDENT_SOURCE}`, 'y')

class TextFail {
  readonly diag: LocalDiag
  constructor(code: 'text.syntax' | 'text.unbalanced' | 'text.missing_other', message: string, start: number, end: number) {
    this.diag = { code, message, span: { start, end } }
  }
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
    ws()
    NAME_RE.lastIndex = i
    const nm = NAME_RE.exec(src)
    if (!nm) {
      if (i >= src.length) throw unclosed()
      throw new TextFail('text.syntax', 'a placeholder must start with a name', open, Math.min(src.length, i + 1))
    }
    const name = nm[0]
    const nameSpan = { start: i, end: i + name.length }
    i += name.length
    ws()
    if (i >= src.length) throw unclosed()
    if (src[i] === '}') { i++; return { k: 'value', name, span: { start: open, end: i } } }
    if (src[i] !== ',') throw new TextFail('text.syntax', `expected '}' or ',' after "${name}"`, i, i + 1)
    i++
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
    return { k: form, name, nameSpan, cases, span: { start: open, end: i } }
  }

  try {
    return { parts: parts(false, false), diagnostics: [] }
  } catch (e) {
    if (!(e instanceof TextFail)) throw e
    return { parts: [{ k: 'literal', text: src, span: { start: 0, end: src.length } }], diagnostics: [e.diag] }
  }
}

/** Visit every placeholder that names a value (value, plural, select), depth first. */
export function forEachTextName(parts: readonly TextPart[], visit: (name: string, span: Span, part: TextPart) => void): void {
  for (const p of parts) {
    if (p.k === 'value') visit(p.name, p.span, p)
    else if (p.k === 'plural' || p.k === 'select') {
      visit(p.name, p.nameSpan, p)
      for (const c of p.cases) forEachTextName(c.parts, visit)
    }
  }
}

export interface TextCheckResult extends TextParseResult { names: Map<TextPart, Resolution> }

export function checkText(src: string, scope: Scope): TextCheckResult {
  const parsed = parseText(src)
  const diagnostics = [...parsed.diagnostics]
  const names = new Map<TextPart, Resolution>()
  forEachTextName(parsed.parts, (name, span, part) => {
    const r = resolveName(name, scope)
    names.set(part, r)
    if (r.k === 'error') { diagnostics.push({ ...r.diag, span }); return }
    const t = resolutionType(r)
    if (t.k === 'unknown' || part.k === 'value' || part.k === 'literal' || part.k === 'number') return
    if (part.k === 'plural' && !isNumeric(t)) {
      diagnostics.push({ code: 'text.plural_not_numeric', message: `plural needs a number; "${name}" is ${tyName(t)}`, span })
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
        diagnostics.push({ code: 'text.select_bad_type', message: `select needs an enum or a string; "${name}" is ${tyName(t)}`, span })
      }
    }
  })
  return { parts: parsed.parts, diagnostics, names }
}
