/*
 * bdf4/registration.ts — register() and unregister(): entities the host
 * creates while the game runs (spec §10.10). The registry itself is
 * entities.ts; this module is the checking and the cleanup.
 *
 *   register     refused whole (register.refused), changing nothing, for an id
 *                without ':' (authored ids never have one) or already an entity, an
 *                undeclared type, a declared field missing, unknown or of the wrong
 *                type, or a variable override that is not a dialogue-owned
 *                per-entity variable of the type or does not fit it.
 *   unregister   refused (unregister.refused), changing nothing, for an id that is
 *                not registered, and while the entity is in use by the dialogue in
 *                play — running, closing or parked: a frame's partner, role or
 *                param, an argument of a queued or waited-for command. Otherwise
 *                everything keyed to it (per-entity variables, memory keys
 *                uid@<id>) and every stored variable naming it are dropped.
 */

import type { EntityResult, RuntimeCore } from './core'
import { RUNTIME_ID } from './entities'
import type { JsonScalar } from './types'
import { fromJson, type Value } from './value'

export function register(rt: RuntimeCore, id: string, type: string, fields: Record<string, JsonScalar> = {}, variables: Record<string, JsonScalar> = {}, opts: { ephemeral?: boolean } = {}): EntityResult {
  const refuse = (why: string): EntityResult => { rt.error('register.refused', `cannot register "${id}": ${why}`); return { ok: false, error: rt.errors[rt.errors.length - 1] } }
  if (!RUNTIME_ID.test(id)) return refuse('a runtime entity id is identifiers joined by ":" (like gen:vendor_4821)')
  if (rt.entities.entries.has(id)) return refuse('it is already an entity')
  const decl = rt.program.schema.types.get(type)?.decl
  if (!decl) return refuse(`no entity type "${type}"`)
  const declared = decl.fields ?? {}
  for (const name of Object.keys(fields)) if (!Object.hasOwn(declared, name)) return refuse(`${type} has no field "${name}"`)
  for (const [name, t] of Object.entries(declared)) {
    if (!Object.hasOwn(fields, name)) return refuse(`field "${name}" is not given`)
    if (!fromJson(rt.program.type(t), fields[name], rt.program.schema, rt.entities)) return refuse(`field "${name}" is not a ${t}`)
  }
  for (const [name, j] of Object.entries(variables)) {
    const v = decl.variables?.[name]
    if (!v || v.owner === 'game') return refuse(`${type} has no dialogue-owned per-entity variable "${name}"`)
    if (!fromJson(rt.program.type(v.type), j, rt.program.schema, rt.entities)) return refuse(`variable "${name}" is not a ${v.type}`)
  }
  rt.entities.add(id, { type, fields: { ...fields }, ...(Object.keys(variables).length ? { variables: { ...variables } } : {}) }, opts.ephemeral === true)
  return { ok: true }
}

export function unregister(rt: RuntimeCore, id: string): EntityResult {
  const refuse = (why: string): EntityResult => { rt.error('unregister.refused', `cannot unregister "${id}": ${why}`); return { ok: false, error: rt.errors[rt.errors.length - 1] } }
  if (!rt.entities.registered.has(id)) return refuse(rt.entities.entries.has(id) ? 'it is authored, not registered' : 'no such entity')
  if (inUse(rt, id)) return refuse('it is in use by the running or the parked dialogue')
  forget(rt, id)
  rt.entities.remove(id)
  return { ok: true }
}

/** Does dialogue state in play (running, closing or parked) refer to an entity? */
function inUse(rt: RuntimeCore, id: string): boolean {
  const refers = (v: JsonScalar | Value | undefined) => (typeof v === 'object' && v !== null ? v.t === 'ref' && v.v === id : v === id)
  const frames = [...rt.stack, ...(rt.parked?.stack ?? [])]
  for (const f of frames) {
    if (f.partner === id || Object.values(f.roles).includes(id) || Object.values(f.params).some(refers)) return true
    if (f.command && Object.values(f.command.args).some(refers)) return true
  }
  if (rt.closing?.waiting && Object.values(rt.closing.waiting.args).some(refers)) return true
  return [...rt.deferred, ...(rt.parked?.deferred ?? [])].some(d => Object.values(d.args).some(refers))
}

/** Drop everything keyed to an entity, and stored variables holding it. */
function forget(rt: RuntimeCore, id: string): void {
  const suffix = `@${id}`
  for (const m of [rt.seen, rt.checks, rt.picks] as Map<string, unknown>[]) for (const k of [...m.keys()]) if (k.endsWith(suffix)) m.delete(k)
  for (const values of [rt.vars.values, rt.parked?.run ?? new Map<string, Value>()]) {
    for (const [k, v] of [...values]) if (k.startsWith(`${id}.`) || (v.t === 'ref' && v.v === id)) values.delete(k)
  }
}
