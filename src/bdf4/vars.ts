/*
 * bdf4/vars.ts — variable storage and routing (spec §6.2, §6.6).
 *
 * Dialogue-owned variables live here; game-owned ones are read and written
 * through the host. One key space for both kinds:
 *
 *   flag.met_piper     a global variable (its declared, dotted name)
 *   marta.rep          a per-entity variable: "<entity id>.<variable>"
 *
 * A dialogue-owned variable that was never set reads as its starting value:
 * for a per-entity variable the entity's own override, else the
 * declared default, else the type's zero value (a ref with no default has
 * none, and reading it fails). Only values that have been set are stored,
 * so a save carries only what play changed.
 *
 * Scopes (§6.2): `save` is never reset; `run` lives for one run — reset(run)
 * forgets every stored run-scope value, so those variables read as their
 * starting values again. The runtime resets it when a dialogue starts at top
 * level and when it closes; a bark swaps in a fresh, private run scope with
 * takeRun() / restoreRun() and leaves the dialogue's run values untouched.
 *
 * Failures throw EvalFailure (eval.ts), so a failed read fails its
 * expression and a failed write skips its action.
 */

import { EvalFailure } from './eval'
import type { HostProvider } from './host'
import type { Program } from './program'
import type { EntityView } from './ty'
import type { VariableDecl, VariableScope } from './types'
import { coerce, fromJson, toJson, zeroValue, type Value } from './value'

/** What a storage key names: a global variable, or an entity's per-entity variable. */
export type VarRef =
  | { k: 'global'; key: string; decl: VariableDecl }
  | { k: 'entity'; key: string; entity: string; variable: string; decl: VariableDecl }

/** What a storage key names, against a program's schema and entities. */
export function varRef(program: Pick<Program, 'schema' | 'entities'>, key: string): VarRef | undefined {
  const g = program.schema.variables.get(key)
  if (g) return { k: 'global', key, decl: g.decl }
  const dot = key.indexOf('.')
  if (dot < 0) return undefined
  return entityVarRef(program, key.slice(0, dot), key.slice(dot + 1))
}

export function entityVarRef(program: Pick<Program, 'schema' | 'entities'>, entity: string, variable: string): VarRef | undefined {
  const entry = program.entities.entries.get(entity)?.decl
  const decl = entry && program.schema.types.get(entry.type)?.decl.variables?.[variable]
  return decl ? { k: 'entity', key: `${entity}.${variable}`, entity, variable, decl } : undefined
}

/** The compiled node's kind (game or dialogue) must agree with the declaration; a stale pack fails. */
function owned(r: VarRef, game: boolean): void {
  if (game !== (r.decl.owner === 'game')) {
    throw new EvalFailure('eval.unresolved', `"${r.key}" is ${r.decl.owner === 'game' ? 'game' : 'dialogue'}-owned, but the pack reads it as ${game ? 'game' : 'dialogue'}-owned (a stale pack)`)
  }
}

export class Variables {
  readonly values = new Map<string, Value>()
  private readonly program: Program
  private readonly host: HostProvider
  /** the schema with the runtime's entities (authored and registered) */
  private readonly view: Pick<Program, 'schema' | 'entities'>

  constructor(program: Program, host: HostProvider, entities: EntityView) {
    this.program = program
    this.host = host
    this.view = { schema: program.schema, entities }
  }

  /** Resolve a storage key; undefined when it names nothing declared. */
  ref(key: string): VarRef | undefined {
    return varRef(this.view, key)
  }

  entityRef(entity: string, variable: string): VarRef | undefined {
    return entityVarRef(this.view, entity, variable)
  }

  /**
   * Read a variable where the compiled node said it lives (`game`: through the host; else
   * dialogue-owned storage). The compiled kind decides, not the schema: a node whose kind no
   * longer matches the declaration (a stale pack) fails rather than guessing.
   */
  read(r: VarRef, game: boolean): Value {
    const ty = this.program.type(r.decl.type)
    owned(r, game)
    if (game) {
      const j = r.k === 'entity' ? this.host.getEntityVariable(r.entity, r.variable) : this.host.getVariable(r.key)
      const v = j === undefined ? null : fromJson(ty, j, this.program.schema, this.view.entities)
      if (!v) throw new EvalFailure('host.bad_value', `the game has no ${r.decl.type} value for "${r.key}" (got ${JSON.stringify(j)})`)
      return v
    }
    const stored = this.values.get(r.key)
    if (stored) return stored
    const start = this.start(r)
    if (!start) throw new EvalFailure('state.unbound', `"${r.key}" has no value and no default`)
    return start
  }

  /** The starting value of a dialogue-owned variable (override, default, zero). */
  start(r: VarRef): Value | null {
    const { schema, entities } = this.view
    const ty = this.program.type(r.decl.type)
    const override = r.k === 'entity' ? entities.entries.get(r.entity)?.decl.variables?.[r.variable] : undefined
    const literal = override ?? r.decl.default
    if (literal !== undefined) return fromJson(ty, literal, schema, entities)
    return zeroValue(ty, schema)
  }

  /** Write a variable where the compiled target said it lives (see read()). */
  write(r: VarRef, v: Value, game: boolean): void {
    const ty = this.program.type(r.decl.type)
    owned(r, game)
    const c = coerce(ty, v, this.view.entities)
    if (!c) throw new EvalFailure('eval.type', `a ${v.t} cannot be stored in "${r.key}" (${r.decl.type})`)
    if (game) {
      if (r.decl.access !== 'read_write') throw new EvalFailure('state.not_writable', `"${r.key}" is a game variable with read access`)
      if (r.k === 'entity') this.host.setEntityVariable(r.entity, r.variable, toJson(c))
      else this.host.setVariable(r.key, toJson(c))
      return
    }
    this.values.set(r.key, c)
  }

  reset(scope: VariableScope): void {
    this.take(scope)
  }

  /** Remove the stored run-scope values and return them (a bark's private run scope starts empty). */
  takeRun(): Map<string, Value> {
    return this.take('run')
  }

  /** Forget the bark's run-scope values and put back the ones takeRun() removed. */
  restoreRun(saved: ReadonlyMap<string, Value>): void {
    this.take('run')
    for (const [k, v] of saved) this.values.set(k, v)
  }

  private take(scope: VariableScope): Map<string, Value> {
    const out = new Map<string, Value>()
    for (const [key, v] of [...this.values]) {
      if ((this.ref(key)?.decl.scope ?? 'save') === scope) { out.set(key, v); this.values.delete(key) }
    }
    return out
  }

  /** Every dialogue-owned variable with its current value (null: no value), sorted by key. */
  dump(): [string, Value | null][] {
    const out: [string, Value | null][] = []
    const add = (r: VarRef | undefined) => {
      if (!r || r.decl.owner === 'game') return
      out.push([r.key, this.values.get(r.key) ?? this.start(r)])
    }
    for (const name of this.program.schema.variables.keys()) add(this.ref(name))
    for (const [id, entry] of this.view.entities.entries) {
      for (const v of Object.keys(this.program.schema.types.get(entry.decl.type)?.decl.variables ?? {})) add(this.entityRef(id, v))
    }
    return out.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  }
}
