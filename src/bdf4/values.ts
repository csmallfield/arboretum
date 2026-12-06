/*
 * bdf4/values.ts — checks for JSON literal values and named bindings.
 *
 * Literal values appear wherever state is written down rather than computed:
 * variable defaults and mocks, param defaults, entity fields, scenario values.
 * They all follow one rule: bool → true/false, int → an integer within
 * ±(2^53 − 1), float → any finite number, string → a string, an enum → the member name as a string
 * ("neutral"), ref:T → the id of an entity of type T.
 *
 * Bindings are name → value maps checked against a declaration: command
 * args, call/jump args (params and roles), entity fields, scenario roles.
 */

import type { LocalDiag } from './diagnostics'
import { tyName, type EntityView, type SchemaView, type Ty } from './scope'
import type { JsonScalar } from './types'
import { isIntInRange } from './value'

export function checkValue(ty: Ty, v: JsonScalar, schema: SchemaView, entities: EntityView): LocalDiag | null {
  const mismatch = (): LocalDiag => ({ code: 'type.mismatch', message: `expected ${describeTy(ty)}, found ${JSON.stringify(v)}` })
  const outOfRange = (): LocalDiag => ({ code: 'literal.out_of_range', message: `${String(v)} is outside the ${ty.k} range (§10.6)` })
  switch (ty.k) {
    case 'unknown': return null
    case 'bool': return typeof v === 'boolean' ? null : mismatch()
    case 'int':
      if (typeof v !== 'number' || !Number.isInteger(v)) return mismatch()
      return isIntInRange(v) ? null : outOfRange()
    case 'float':
      if (typeof v !== 'number') return mismatch()
      return Number.isFinite(v) ? null : outOfRange()
    case 'string': return typeof v === 'string' ? null : mismatch()
    case 'enum': {
      if (typeof v !== 'string') return mismatch()
      const members = schema.enums.get(ty.name)?.decl.members ?? []
      return members.includes(v) ? null : { code: 'enum.unknown_member', message: `enum ${ty.name} has no member "${v}"` }
    }
    case 'ref': {
      if (typeof v !== 'string') return mismatch()
      const entry = entities.entries.get(v)
      if (!entry) return { code: 'ref.unknown_entity', message: `no entity "${v}"` }
      return entry.decl.type === ty.entityType ? null : { code: 'type.mismatch', message: `"${v}" is a ${entry.decl.type}, expected ${ty.entityType}` }
    }
  }
}

function describeTy(ty: Ty): string {
  if (ty.k === 'enum') return `a member of ${ty.name}`
  if (ty.k === 'ref') return `a ${ty.entityType} entity id`
  return tyName(ty)
}

export interface BindingProblems { missing: string[]; unknown: string[] }

/** Compare given binding names with declared ones; `required` names must be given. */
export function compareBindings(given: Iterable<string>, declared: Iterable<string>, required: Iterable<string>): BindingProblems {
  const g = new Set(given)
  const d = new Set(declared)
  return {
    missing: [...required].filter(n => !g.has(n)),
    unknown: [...g].filter(n => !d.has(n)),
  }
}
