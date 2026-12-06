/*
 * bdf4/preview.ts — a line text rendered for an author, without a runtime.
 *
 * The editor shows, under a text field, what the line would say. With a
 * Playtest run it can pass the run's values (`valueOf`); otherwise names
 * fall back to what is known statically: an authored entity's field values
 * (`{pc.name}` → the player's name), a variable's or param's default, an
 * enum's first member. A placeholder whose value cannot be known shows as
 * ‹its source›. Plurals use the known number (else `other`, `#` shown as
 * "n"); selects the known member or string (else `other`).
 *
 * This is a preview, not the runtime's rendering (render.ts evaluates the
 * compiled form with the real failure rules); it never throws.
 */

import { formatValue } from './value'
import { resolveName, type Scope } from './scope'
import { parseText, type TextPart } from './text'
import type { JsonScalar } from './types'

/** A value the caller knows for a name (a Playtest run's state), or undefined. */
export type ValueOf = (name: string) => JsonScalar | undefined

function staticValue(name: string, scope: Scope): JsonScalar | undefined {
  const r = resolveName(name, scope)
  const entityName = (id: string) => {
    const real = id === 'pc' ? scope.entities.player ?? id : id
    const n = scope.entities.entries.get(real)?.decl.fields?.name
    return typeof n === 'string' ? n : real
  }
  switch (r.k) {
    case 'entity': return scope.entities.entries.has(r.entity) || r.entity === 'pc' ? entityName(r.entity) : undefined
    case 'entity_field': {
      const id = r.entity === 'pc' ? scope.entities.player ?? '' : r.entity
      return scope.entities.entries.get(id)?.decl.fields?.[r.field]
    }
    case 'entity_variable': {
      const id = r.entity === 'pc' ? scope.entities.player ?? '' : r.entity
      return scope.entities.entries.get(id)?.decl.variables?.[r.variable] ?? (scope.entities.entries.has(id) ? r.decl.default : undefined)
    }
    case 'variable': return r.decl.default ?? r.decl.mock
    case 'enum_member': return r.member
    default: return undefined
  }
}

export function previewText(src: string, scope: Scope, valueOf?: ValueOf): string {
  const parsed = parseText(src)
  if (parsed.diagnostics.length) return src
  const value = (p: Extract<TextPart, { src: string }>): JsonScalar | undefined => {
    if (p.expr.k === 'name') return valueOf?.(p.expr.name) ?? staticValue(p.expr.name, scope)
    if (p.expr.k === 'number' || p.expr.k === 'string' || p.expr.k === 'bool') return p.expr.value
    return undefined
  }
  const show = (v: JsonScalar): string => (typeof v === 'number' ? formatValue(Number.isInteger(v) ? { t: 'int', v } : { t: 'float', v }) ?? String(v) : String(v))
  const walk = (parts: readonly TextPart[], n: string): string => parts.map(p => {
    switch (p.k) {
      case 'literal': return p.text
      case 'number': return n
      case 'value': { const v = value(p); return v === undefined ? `‹${p.src.trim()}›` : show(v) }
      case 'plural': {
        const v = value(p)
        const num = typeof v === 'number' ? v : undefined
        const c = (num !== undefined && (p.cases.find(x => x.key === `=${num}`) ?? (num === 1 ? p.cases.find(x => x.key === 'one') : undefined))) || p.cases.find(x => x.key === 'other')
        return c ? walk(c.parts, num !== undefined ? show(num) : 'n') : ''
      }
      case 'select': {
        const v = value(p)
        const c = (typeof v === 'string' && p.cases.find(x => x.key === v)) || p.cases.find(x => x.key === 'other')
        return c ? walk(c.parts, n) : ''
      }
    }
  }).join('')
  return walk(parsed.parts, 'n')
}
