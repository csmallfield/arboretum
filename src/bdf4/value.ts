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
 * formatValue() is the one way a value becomes text — in rendered text,
 * transcripts, call keys and messages (spec §10.6): an int as a plain
 * decimal integer; a float in fixed point with at most four fractional
 * digits (formatFloat, the canonical float printer), which refuses NaN,
 * infinities and magnitudes from 2^53 / 10000 up (undefined: the caller
 * fails, §10.5); bools true / false; enums and refs as member name and
 * entity id.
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

/**
 * The int range (spec §10.6): ±(2^53 − 1), what every mainstream language represents exactly
 * (JavaScript doubles, 64-bit ints). A result outside it is a runtime failure, never wraparound.
 */
export const INT_MAX = 2 ** 53 - 1

/** An int inside the range (an integer with |n| ≤ 2^53 − 1). */
export const isIntInRange = (n: number): boolean => Number.isInteger(n) && Math.abs(n) <= INT_MAX

export function isNum(v: Value): v is { t: 'int' | 'float'; v: number } {
  return v.t === 'int' || v.t === 'float'
}

/**
 * A JSON literal as a value of the declared type, or null when it does not
 * fit (wrong JSON type, non-integer or out-of-range int, non-finite float,
 * unknown enum member, unknown entity id or an entity id of another type).
 */
export function fromJson(ty: Ty, j: unknown, schema: TypeSchema, entities: EntityView): Value | null {
  switch (ty.k) {
    case 'bool': return typeof j === 'boolean' ? bool(j) : null
    case 'int': return typeof j === 'number' && isIntInRange(j) ? int(j) : null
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

/** An int as text: a plain decimal integer (ints are within ±(2^53 − 1), so never an exponent). */
export function formatInt(n: number): string {
  return n === 0 ? '0' : String(n)
}

/** Below this magnitude formatFloat is exact: |x| · 10000 stays under 2^53. */
export const FLOAT_PRINT_LIMIT = 2 ** 53 / 10000

/**
 * The canonical float printer (spec §10.6), in IEEE-754 double operations every language
 * performs identically: n = floor(|x| · 10000 + 0.5); frac = n mod 10000; whole = (n − frac) /
 * 10000; then whole, and if frac > 0 a point and frac as four digits with trailing zeros
 * removed; a minus sign only when x < 0 and n > 0 (so -0 and -0.00001 print "0"). undefined
 * (refused) for NaN, infinities and |x| ≥ 2^53 / 10000.
 */
export function formatFloat(x: number): string | undefined {
  if (!(Math.abs(x) < FLOAT_PRINT_LIMIT)) return undefined
  const n = Math.floor(Math.abs(x) * 10000 + 0.5)
  const frac = n % 10000
  const whole = (n - frac) / 10000
  let out = String(whole)
  if (frac > 0) out += '.' + String(frac).padStart(4, '0').replace(/0+$/, '')
  return x < 0 && n > 0 ? '-' + out : out
}

/**
 * A value as text (spec §10.6): ints plain, floats by formatFloat, bools true / false, enums as
 * member names, refs as entity ids. undefined when the printer refuses a float.
 */
export function formatValue(v: Value): string | undefined {
  switch (v.t) {
    case 'int': return formatInt(v.v)
    case 'float': return formatFloat(v.v)
    case 'bool': return v.v ? 'true' : 'false'
    default: return v.v
  }
}
