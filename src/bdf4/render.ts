/*
 * bdf4/render.ts — rendering line text at run time (spec §9.2, §10.5).
 *
 * compileText() parses a text (text.ts) and resolves every placeholder name
 * once, like compileExpr(). renderText() then produces the string a host
 * shows:
 *
 *   {name}                      the value, printed for players:
 *                                 numbers   without decimal noise (20, 2.5)
 *                                 bool      true / false
 *                                 enum      the member name
 *                                 ref       the cast entry's `name` field if its type
 *                                           declares a string field `name`, else its id
 *   {n, plural, =0 {…} one {…} other {…}}
 *                               an exact `=N` key matching the number wins; else the
 *                               plural rule's category if that case exists; else other.
 *                               `#` prints the number of the innermost plural.
 *   {x, select, a {…} other {…}} the case keyed by the enum member or the string, else other
 *
 * The plural rule is a function of the number, supplied per locale. The
 * source-locale default is English: exactly 1 is `one`, everything else is
 * `other`.
 *
 * A placeholder whose value fails to evaluate renders as the empty string
 * (the text row of the failure table in eval.ts) and is reported; the rest
 * of the text still renders.
 */

import { EvalFailure, type EvalEnv, type Report } from './eval'
import { resolveName, type CastView, type Resolution, type SchemaView, type Scope } from './scope'
import { parseText, type TextPart } from './text'
import { formatNumber, isNum, type Value } from './value'

export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other'
export type PluralRule = (n: number) => PluralCategory

export const englishPlural: PluralRule = n => (n === 1 ? 'one' : 'other')

export interface CompiledText {
  parts: TextPart[]
  names: Map<TextPart, Resolution>
}

export function compileText(src: string, scope: Scope): CompiledText {
  const { parts } = parseText(src)
  const names = new Map<TextPart, Resolution>()
  const walk = (ps: readonly TextPart[]) => {
    for (const p of ps) {
      if (p.k === 'value' || p.k === 'plural' || p.k === 'select') names.set(p, resolveName(p.name, scope))
      if (p.k === 'plural' || p.k === 'select') for (const c of p.cases) walk(c.parts)
    }
  }
  walk(parts)
  return { parts, names }
}

export interface RenderContext {
  env: EvalEnv
  report: Report
  plural: PluralRule
  schema: SchemaView
  cast: CastView
}

export function renderText(t: CompiledText, ctx: RenderContext): string {
  return renderParts(t.parts, t, ctx, undefined)
}

function renderParts(parts: readonly TextPart[], t: CompiledText, ctx: RenderContext, hash: number | undefined): string {
  let out = ''
  for (const p of parts) {
    if (p.k === 'literal') { out += p.text; continue }
    if (p.k === 'number') { out += hash === undefined ? '#' : formatNumber(hash); continue }
    const v = read(p, t, ctx)
    if (v === undefined) continue
    if (p.k === 'value') { out += displayValue(v, ctx); continue }
    if (p.k === 'plural') {
      if (!isNum(v)) { ctx.report('eval.type', `plural needs a number, found ${v.t}`); continue }
      const exact = p.cases.find(c => c.key.startsWith('=') && Number(c.key.slice(1)) === v.v)
      const cat = ctx.plural(v.v)
      const chosen = exact ?? p.cases.find(c => c.key === cat) ?? p.cases.find(c => c.key === 'other')
      if (chosen) out += renderParts(chosen.parts, t, ctx, v.v)
      continue
    }
    if (p.k === 'select') {
      const key = v.t === 'enum' || v.t === 'string' ? v.v : undefined
      const chosen = p.cases.find(c => c.key === key && key !== 'other') ?? p.cases.find(c => c.key === 'other')
      if (chosen) out += renderParts(chosen.parts, t, ctx, hash)
    }
  }
  return out
}

function read(p: TextPart, t: CompiledText, ctx: RenderContext): Value | undefined {
  const r = t.names.get(p)
  try {
    if (!r || r.k === 'error') throw new EvalFailure('eval.unresolved', `"${'name' in p ? p.name : '?'}" does not resolve`)
    if (r.k === 'enum_member') return { t: 'enum', e: r.enumName, v: r.member }
    return ctx.env.read(r)
  } catch (e) {
    if (e instanceof EvalFailure) { ctx.report(e.code, e.message); return undefined }
    throw e
  }
}

/** A value as players see it. */
export function displayValue(v: Value, ctx: Pick<RenderContext, 'schema' | 'cast'>): string {
  switch (v.t) {
    case 'int': case 'float': return formatNumber(v.v)
    case 'bool': return v.v ? 'true' : 'false'
    case 'ref': {
      const entry = ctx.cast.entries.get(v.v)?.decl
      const hasName = entry && ctx.schema.types.get(entry.type)?.decl.fields?.name === 'string'
      const name = hasName ? entry.fields?.name : undefined
      return typeof name === 'string' ? name : v.v
    }
    default: return v.v
  }
}
