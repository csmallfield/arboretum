/*
 * bdf4/value.ts — runtime values and their conversions (spec §10.6).
 *
 * The runtime evaluates with tagged values so that int and float stay
 * distinct exactly as their declared types say (int / int truncates, a float
 * variable holding 3 still divides like a float). Every engine port has the
 * same distinction natively (GDScript int and float), so ports mirror this
 * one-to-one:
 *
 *   bool  int  float  string     as their names say
 *   enum                         the member name, with its enum
 *   ref                          an entity id
 *
 * At every boundary — defaults, entity fields and overrides, host values,
 * save blobs, scenario setups — values are JSON scalars (spec §16 #15) and
 * are converted here against a declared type: fromJson() refuses a value
 * that does not fit, coerce() is the single widening rule (int → float).
 *
 * formatNumber() is the one way numbers print, in text and transcripts:
 * the shortest decimal that round-trips (20 → "20", 2.5 → "2.5", a float
 * 2.0 → "2"), as JavaScript's Number#toString writes it; -0 prints "0".
 */

import type { EntityView, Ty, TypeSchema } from './ty'
import type { JsonScalar } from './types'

export type Value =
  | { t: 'bool'; v: boolean }
  | { t: 'int'; v: number }
  | { t: 'float'; v: number }
  | { t: 'string'; v: string }
  | { t: 'enum'; e: string; v: string }
  | { t: 'ref'; v: string }

/** An int value; -0 becomes 0 so ints never print as "-0". */
export const int = (v: number): Value => ({ t: 'int', v: v === 0 ? 0 : v })
export const float = (v: number): Value => ({ t: 'float', v: v === 0 ? 0 : v })
export const bool = (v: boolean): Value => ({ t: 'bool', v })
export const str = (v: string): Value => ({ t: 'string', v })
export const ref = (v: string): Value => ({ t: 'ref', v })

export function isNum(v: Value): v is { t: 'int' | 'float'; v: number } {
  return v.t === 'int' || v.t === 'float'
}

/**
 * A JSON literal as a value of the declared type, or null when it does not
 * fit (wrong JSON type, non-integer int, unknown enum member, unknown entity id
 * or an entity id of another type).
 */
export function fromJson(ty: Ty, j: unknown, schema: TypeSchema, entities: EntityView): Value | null {
  switch (ty.k) {
    case 'bool': return typeof j === 'boolean' ? bool(j) : null
    case 'int': return typeof j === 'number' && Number.isInteger(j) ? int(j) : null
    case 'float': return typeof j === 'number' && Number.isFinite(j) ? float(j) : null
    case 'string': return typeof j === 'string' ? str(j) : null
    case 'enum':
      return typeof j === 'string' && (schema.enums.get(ty.name)?.decl.members ?? []).includes(j) ? { t: 'enum', e: ty.name, v: j } : null
    case 'ref':
      return typeof j === 'string' && entities.entries.get(j)?.decl.type === ty.entityType ? ref(j) : null
    case 'unknown': return null
  }
}

export function toJson(v: Value): JsonScalar {
  return v.v
}

/** The zero value of a type (§16 #16); refs have none ("no entity"). */
export function zeroValue(ty: Ty, schema: TypeSchema): Value | null {
  switch (ty.k) {
    case 'bool': return bool(false)
    case 'int': return int(0)
    case 'float': return float(0)
    case 'string': return str('')
    case 'enum': {
      const first = schema.enums.get(ty.name)?.decl.members[0]
      return first === undefined ? null : { t: 'enum', e: ty.name, v: first }
    }
    default: return null
  }
}

/**
 * A value as the declared type for storage or binding: int widens to float,
 * everything else must already match. null when it does not fit.
 */
export function coerce(ty: Ty, v: Value, entities: EntityView): Value | null {
  switch (ty.k) {
    case 'float': return isNum(v) ? float(v.v) : null
    case 'int': return v.t === 'int' ? v : null
    case 'bool': case 'string': return v.t === ty.k ? v : null
    case 'enum': return v.t === 'enum' && v.e === ty.name ? v : null
    case 'ref': return v.t === 'ref' && entities.entries.get(v.v)?.decl.type === ty.entityType ? v : null
    case 'unknown': return null
  }
}

/** == on values: numbers compare numerically across int and float; otherwise same kind and same value. */
export function sameValue(a: Value, b: Value): boolean {
  if (isNum(a) && isNum(b)) return a.v === b.v
  if (a.t !== b.t) return false
  if (a.t === 'enum') return a.e === (b as { e: string }).e && a.v === b.v
  return a.v === b.v
}

export function formatNumber(n: number): string {
  return n === 0 ? '0' : String(n)
}

/** A value as transcripts and save dumps print it: refs as entity ids, enums as member names. */
export function formatValue(v: Value): string {
  switch (v.t) {
    case 'int': case 'float': return formatNumber(v.v)
    case 'bool': return v.v ? 'true' : 'false'
    default: return v.v
  }
}
