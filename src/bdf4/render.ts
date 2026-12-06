/*
 * bdf4/render.ts — rendering compiled line text at run time (spec §9.2,
 * §10.3.1, §10.5). A text arrives compiled (compiled.ts CText): literal
 * runs, value parts, `#`, and plural / select parts, each holding a
 * compiled expression. renderText() produces the string a host shows:
 *
 *   lit                         the run as written
 *   value                       the value, printed for players:
 *                                 numbers   as value.ts formatValue prints them (20, 2.5);
 *                                           a float the printer refuses fails the placeholder
 *                                 bool      true / false
 *                                 enum      the member name
 *                                 ref       the entity's `name` field if its type
 *                                           declares a string field `name`, else its id
 *   plural                      an exact `=N` key matching the number wins; else the
 *                               plural rule's category if that case exists; else other.
 *   hash                        the number of the innermost plural (`#`)
 *   select                      the case keyed by the enum member or the string, else other
 *
 * The plural rule is a function of the number, supplied per locale. The
 * source-locale default is English: exactly 1 is `one`, everything else is
 * `other`.
 *
 * A placeholder whose expression fails renders as the empty string (the
 * text row of the failure table in eval.ts) and is reported; the rest of
 * the text still renders.
 */

import type { CText, CTextPart } from './compiled'
import { EvalFailure, evaluate, type EvalEnv, type Report } from './eval'
import type { EntityView, TypeSchema } from './ty'
import { formatValue, isNum, type Value } from './value'

export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other'
export type PluralRule = (n: number) => PluralCategory

export const englishPlural: PluralRule = n => (n === 1 ? 'one' : 'other')

export interface RenderContext {
  env: EvalEnv
  report: Report
  plural: PluralRule
  schema: TypeSchema
  entities: EntityView
}

export function renderText(t: CText, ctx: RenderContext): string {
  return renderParts(t.parts, ctx, undefined)
}

/** `hash` is the innermost plural's number, already printed. */
function renderParts(parts: readonly CTextPart[], ctx: RenderContext, hash: string | undefined): string {
  let out = ''
  for (const p of parts) {
    if (p.k === 'lit') { out += p.v; continue }
    if (p.k === 'hash') { out += hash ?? '#'; continue }
    const v = read(p, ctx)
    if (v === undefined) continue
    if (p.k === 'value') {
      const shown = displayValue(v, ctx)
      if (shown === undefined) { ctx.report('eval.out_of_range', `${v.v} cannot be printed`); continue }
      out += shown
      continue
    }
    const cases = p.cases
    const pick = (key: string | undefined) => (key !== undefined && Object.hasOwn(cases, key) ? cases[key] : undefined)
    if (p.k === 'plural') {
      if (!isNum(v)) { ctx.report('eval.type', `plural needs a number, found ${v.t}`); continue }
      const printed = formatValue(v)
      if (printed === undefined) { ctx.report('eval.out_of_range', `${v.v} cannot be printed`); continue }
      const chosen = pick(`=${printed}`) ?? pick(ctx.plural(v.v)) ?? pick('other')
      if (chosen) out += renderParts(chosen, ctx, printed)
      continue
    }
    const key = v.t === 'enum' || v.t === 'string' ? v.v : undefined
    const chosen = (key !== 'other' ? pick(key) : undefined) ?? pick('other')
    if (chosen) out += renderParts(chosen, ctx, hash)
  }
  return out
}

function read(p: Extract<CTextPart, { e: unknown }>, ctx: RenderContext): Value | undefined {
  try {
    return evaluate(p.e, ctx.env)
  } catch (e) {
    if (e instanceof EvalFailure) { ctx.report(e.code, e.message); return undefined }
    throw e
  }
}

/** A value as players see it; undefined when the float printer refuses it (§10.6). */
export function displayValue(v: Value, ctx: Pick<RenderContext, 'schema' | 'entities'>): string | undefined {
  switch (v.t) {
    case 'ref': {
      const entry = ctx.entities.entries.get(v.v)?.decl
      const hasName = entry && ctx.schema.types.get(entry.type)?.decl.fields?.name === 'string'
      const name = hasName ? entry.fields?.name : undefined
      return typeof name === 'string' ? name : v.v
    }
    default: return formatValue(v)
  }
}
