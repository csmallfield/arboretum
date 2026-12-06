/*
 * bdf4/structure.ts — checks a parsed JSON value against its shape and
 * returns a cleaned copy that matches the TypeScript types.
 *
 * Loading must never throw and whatever is sound must stay usable, so a
 * problem removes as little as possible:
 *
 *   - a member with the wrong JSON type, or an unknown member, is dropped
 *     from its object (the object stays);
 *   - an object missing a required member is dropped from its parent array
 *     or map (a node without a speaker cannot be used as a Line);
 *   - a bad identity uid or a bad declared name is reported but kept, so
 *     references to it still resolve and one typo does not cascade.
 *
 * When an object carrying a `uid` is dropped, `onDropped` hears the uid, so
 * later checks can avoid reporting references to it as unknown.
 *
 * Which members exist, which are required and their order all come from
 * shapes.ts; nothing here restates them.
 */

import { at, diag, type Diagnostic } from './diagnostics'
import { isJsonObject, type JsonValue } from './json'
import { isDottedIdent, isIdent } from './names'
import { SHAPES, nodeMembers, optionShape, type Field, type Member } from './shapes'
import { isUid } from './uid'

/** <runtime id>.<variable>: a per-entity variable of an entity registered at run time (gen:vendor_1.rep) */
const RUNTIME_STATE_KEY = /^[A-Za-z_][A-Za-z0-9_]*(?::[A-Za-z0-9_]+)+\.[A-Za-z_][A-Za-z0-9_]*$/
import { isIntInRange } from './value'

export interface StructureContext {
  file: string
  out: Diagnostic[]
  onDropped?: (uid: string) => void
}

/** Validate `value` against `field`. Returns the cleaned value, or undefined if it must be dropped. */
export function checkField(value: JsonValue, field: Field, path: string, ctx: StructureContext): unknown {
  const wrong = (expected: string): undefined => {
    ctx.out.push(diag('struct.wrong_type', `expected ${expected}, found ${describe(value)}`, { file: ctx.file, path }))
    return undefined
  }
  switch (field.k) {
    case 'string': return typeof value === 'string' ? value : wrong('a string')
    case 'bool': return typeof value === 'boolean' ? value : wrong('true or false')
    case 'number':
      if (typeof value !== 'number') return wrong('a number')
      if (!Number.isFinite(value)) ctx.out.push(diag('literal.out_of_range', 'a number is not finite', { file: ctx.file, path }))
      return value
    case 'int':
      if (typeof value !== 'number' || !Number.isInteger(value)) return wrong('an integer')
      if (!isIntInRange(value)) ctx.out.push(diag('literal.out_of_range', `${value} is outside ±(2^53 − 1)`, { file: ctx.file, path }))
      return value
    case 'scalar':
      return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : wrong('a string, number or boolean')
    case 'ident':
      if (typeof value !== 'string') return wrong('a name')
      if (!isIdent(value)) ctx.out.push(diag('decl.bad_name', `"${value}" is not a valid name`, { file: ctx.file, path }))
      return value
    case 'uid':
      if (typeof value !== 'string') return wrong('a uid')
      if (!isUid(value, field.kind)) {
        ctx.out.push(diag('uid.bad_format', `"${value}" is not a valid ${field.kind}_ uid (${field.kind}_ + 10 base32 characters)`, { file: ctx.file, path, uid: value }))
      }
      return value
    case 'oneOf':
      if (typeof value === 'string' && field.values.includes(value)) return value
      return wrong(field.values.map(v => `"${v}"`).join(' or '))
    case 'array': {
      if (!Array.isArray(value)) return wrong('an array')
      const out: unknown[] = []
      value.forEach((el, i) => {
        const v = checkField(el, field.of, at(path, i), ctx)
        if (v !== undefined) out.push(v)
      })
      return out
    }
    case 'map': {
      if (!isJsonObject(value)) return wrong('an object')
      const out: Record<string, unknown> = {}
      for (const [key, el] of Object.entries(value)) {
        const p = at(path, key)
        if (field.keys === 'entity_id' && key.includes(':')) ctx.out.push(diag('entity.bad_id', `"${key}" contains ':', which only entities registered at runtime use`, { file: ctx.file, path: p }))
        else if (field.keys === 'entity_id' && !isIdent(key)) ctx.out.push(diag('decl.bad_name', `"${key}" is not a valid name`, { file: ctx.file, path: p }))
        if (field.keys === 'ident' && !isIdent(key)) ctx.out.push(diag('decl.bad_name', `"${key}" is not a valid name`, { file: ctx.file, path: p }))
        if (field.keys === 'dotted' && !isDottedIdent(key)) ctx.out.push(diag('decl.bad_name', `"${key}" is not a valid dotted name`, { file: ctx.file, path: p }))
        if (field.keys === 'state_key' && !isDottedIdent(key) && !RUNTIME_STATE_KEY.test(key)) ctx.out.push(diag('decl.bad_name', `"${key}" is not a variable name`, { file: ctx.file, path: p }))
        const v = checkField(el, field.of, p, ctx)
        if (v !== undefined) out[key] = v
      }
      return out
    }
    case 'shape': return checkObject(value, SHAPES[field.shape], path, ctx)
    case 'option':
      if (!isJsonObject(value)) return wrong('an object')
      return checkObject(value, SHAPES[optionShape(value)], path, ctx)
    case 'node': {
      if (!isJsonObject(value)) return wrong('an object')
      if (!('type' in value)) {
        ctx.out.push(diag('struct.missing_member', 'node has no "type"', { file: ctx.file, path, uid: uidOf(value) }))
        return dropped(value, ctx)
      }
      const members = nodeMembers(value.type)
      if (!members) {
        ctx.out.push(diag('struct.unknown_node_type', `unknown node type ${JSON.stringify(value.type)}`, { file: ctx.file, path: at(path, 'type'), uid: uidOf(value) }))
        return dropped(value, ctx)
      }
      return checkObject(value, members, path, ctx)
    }
  }
}

function checkObject(value: JsonValue, members: readonly Member[], path: string, ctx: StructureContext): unknown {
  if (!isJsonObject(value)) {
    ctx.out.push(diag('struct.wrong_type', `expected an object, found ${describe(value)}`, { file: ctx.file, path }))
    return undefined
  }
  const uid = uidOf(value)
  const out: Record<string, unknown> = {}
  let ok = true
  const known = new Set<string>()
  for (const m of members) {
    known.add(m.name)
    const p = at(path, m.name)
    if (!Object.hasOwn(value, m.name)) {
      if (m.required) {
        ctx.out.push(diag('struct.missing_member', `missing required "${m.name}"`, { file: ctx.file, path, uid }))
        ok = false
      }
      continue
    }
    const v = checkField(value[m.name], m.field, p, ctx)
    if (v === undefined) { if (m.required) ok = false; continue }
    if (isEmptyCollection(v) && collectionMustBeNonEmpty(m.field)) {
      ctx.out.push(diag('struct.empty_collection', `"${m.name}" must not be empty`, { file: ctx.file, path: p, uid }))
      if (m.required) ok = false
      continue
    }
    out[m.name] = v
  }
  for (const key of Object.keys(value)) {
    if (!known.has(key)) {
      ctx.out.push(diag('struct.unknown_member', `unknown member "${key}"`, { file: ctx.file, path: at(path, key), uid }))
    }
  }
  return ok ? out : dropped(value, ctx)
}

function collectionMustBeNonEmpty(f: Field): boolean {
  return (f.k === 'array' || f.k === 'map') && f.nonEmpty === true
}

export function isEmptyCollection(v: unknown): boolean {
  if (Array.isArray(v)) return v.length === 0
  return typeof v === 'object' && v !== null && Object.keys(v).length === 0
}

function uidOf(v: { [k: string]: JsonValue }): string | undefined {
  return typeof v.uid === 'string' ? v.uid : undefined
}

function dropped(v: { [k: string]: JsonValue }, ctx: StructureContext): undefined {
  const uid = uidOf(v)
  if (uid !== undefined) ctx.onDropped?.(uid)
  return undefined
}

function describe(v: JsonValue): string {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'an array'
  if (typeof v === 'object') return 'an object'
  return typeof v === 'string' ? `the string ${JSON.stringify(v)}` : `${typeof v} ${JSON.stringify(v)}`
}
