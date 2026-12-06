/*
 * bdf4/rewrite.ts — change the names inside expressions and texts by their
 * exact source spans.
 *
 * Refactorings (refactor.ts) and copies under fresh uids (clone.ts) must
 * rewrite names inside `when`s, arguments and line texts: a role renamed
 * from `guard` to `warden` turns `guard.rep >= Rep.friend` into
 * `warden.rep >= Rep.friend`, a duplicated node's `seen(l_…)` points at the
 * copy's line. That is never done by searching the source text — `'guard'`
 * inside a string literal, `guards.count` or a uid inside a quoted string
 * must stay as they are — but by parsing (expr.ts, text.ts), visiting the
 * name nodes and splicing replacements in at their spans, so everything else
 * in the source (spacing, parentheses, literals) is kept byte for byte.
 *
 * A source that does not parse is returned unchanged (there is nothing
 * reliable to rewrite; the validator reports it), and `rewritten` says so.
 */

import type { Span } from './diagnostics'
import { parseExpr, walkExpr, type Expr } from './expr'
import { forEachTextExpr, parseText } from './text'

/** A name node of an expression: a dotted name, with whether it is the argument of seen()/count(). */
export interface NameSite {
  name: string
  span: Span
  /** the callee when this name is an argument of a call (seen(l_…) → 'seen') */
  argOf?: string
}

/** What to put in place of a name: the whole name's new text, or undefined to keep it. */
export type NameRewriter = (site: NameSite) => string | undefined

export interface Edit { span: Span; text: string }

/** Splice non-overlapping edits into a string (in any order). */
export function applyEdits(src: string, edits: readonly Edit[]): string {
  const sorted = [...edits].sort((a, b) => b.span.start - a.span.start)
  let out = src
  for (const e of sorted) out = out.slice(0, e.span.start) + e.text + out.slice(e.span.end)
  return out
}

function nameEdits(expr: Expr, offset: number, fn: NameRewriter, out: Edit[]): void {
  const argOf = new Map<Expr, string>()
  walkExpr(expr, e => {
    if (e.k === 'call') for (const a of e.args) argOf.set(a, e.callee)
    if (e.k !== 'name') return
    const callee = argOf.get(e)
    const text = fn({ name: e.name, span: e.span, ...(callee ? { argOf: callee } : {}) })
    if (text !== undefined && text !== e.name) out.push({ span: { start: e.span.start + offset, end: e.span.end + offset }, text })
  })
}

/** Rewrite the names of an expression source. Unparseable sources come back unchanged. */
export function rewriteExpr(src: string, fn: NameRewriter): string {
  const p = parseExpr(src)
  if (!p.ok) return src
  const edits: Edit[] = []
  nameEdits(p.expr, 0, fn, edits)
  return edits.length ? applyEdits(src, edits) : src
}

/** Rewrite the names inside every placeholder of a line text. Unparseable texts come back unchanged. */
export function rewriteText(src: string, fn: NameRewriter): string {
  const p = parseText(src)
  if (p.diagnostics.length) return src
  const edits: Edit[] = []
  forEachTextExpr(p.parts, part => nameEdits(part.expr, part.at, fn, edits))
  return edits.length ? applyEdits(src, edits) : src
}

/** Replace the head segment of a dotted name (`guard` in `guard.rep`) when it equals `from`. */
export const renameHead = (from: string, to: string): NameRewriter => site => {
  const dot = site.name.indexOf('.')
  const head = dot < 0 ? site.name : site.name.slice(0, dot)
  return head === from ? to + (dot < 0 ? '' : site.name.slice(dot)) : undefined
}

/** Replace uids named in seen()/count() by the map (old → new); other names are untouched. */
export const renameUids = (map: ReadonlyMap<string, string>): NameRewriter => site =>
  site.argOf === 'seen' || site.argOf === 'count' ? map.get(site.name) : undefined
