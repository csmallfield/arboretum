/*
 * bdf4/mock-host.ts — a HostProvider with no game behind it (spec §12.1).
 *
 * Used by tests, conformance and (later) the editor's Playtest. Game-owned
 * state is mocked in this order:
 *
 *   variables   the setup's value → the declaration's `mock` → the type's zero value
 *   functions   the setup's value for that exact call → the declaration's `mock`
 *               (a constant expression) → the return type's zero value
 *
 * (A ref-typed variable or function with neither has no value; the runtime
 * reports it.) The mock is strict: it serves only game-owned variables, of
 * the shape asked (getVariable: global; getEntityVariable: per-entity), and
 * writes only game-owned read_write ones, so a runtime that routes state by
 * anything but the compiled node kind fails visibly. It keeps the host
 * interaction log a conformance transcript prints (spec §17): the set of names
 * read, the set of canonical call keys, and every write in order. Every command the
 * runtime runs is recorded in `commands`, in order. No check is resolved here
 * unless `checks` forces it.
 *
 * Function calls are matched by a canonical key, `name(arg, …)`, with each
 * argument written as a literal of its declared type: strings quoted
 * ('text'), enum members as Enum.member, entities as entity ids, numbers as
 * formatValue prints them (a float the printer refuses makes no key). A setup key written as source ("has_item(ledger)",
 * "greet(Rep.friend, 'hi')") is brought to the same form by canonicalCall()
 * — the only place a parser is used here (this is tooling: a port's
 * conformance runner can store keys that are already canonical, as every
 * case in examples/wayside.expected.json is, and never parse).
 *
 * A Setup is a scenario's starting state (layout files, §12.1) without its
 * start: entities registered at run time, variables (dialogue- or game-owned,
 * global or per-entity), function results, seen uids and the random seed. playtest() makes a runtime and a
 * mock host from one.
 */

import { EvalFailure, evaluate, type EvalEnv } from './eval'
import { parseExpr, type Expr } from './expr'
import type { CheckRequest, CommandCall, EndStep, HostProvider } from './host'
import type { Program } from './program'
import { Runtime, type RuntimeOptions, type StartOptions } from './runtime'
import { parseTypeName, T, type EntityView, type TypeSchema } from './ty'
import type { JsonScalar, Scenario, Uid } from './types'
import type { TypeName } from './types'
import { formatValue, fromJson, toJson, zeroValue, type Value } from './value'
import { varRef, type VarRef } from './vars'

/** An entity the game registers (register(id, type, fields, variables, { ephemeral })). */
export interface EntitySpec {
  id: string
  type: string
  fields?: Record<string, JsonScalar>
  variables?: Record<string, JsonScalar>
  ephemeral?: boolean
}

export interface Setup {
  seed?: number
  variables?: Record<string, JsonScalar>
  /** a call written as source → its result */
  functions?: Record<string, JsonScalar>
  /** memory keys: a uid, or uid@<entity id> for a uid of a per_partner conversation */
  seen?: string[]
  /** entities the game registers before anything else is applied (a scenario's runtime entities) */
  entities?: EntitySpec[]
}

/**
 * Register an entity as the game would: into the runtime, and — when ephemeral — into the host's
 * ephemeral set too (host state, registered again into a fresh runtime on a reload). The one way the
 * conformance runner's `register` runs and a setup's (a scenario's) `entities` register an entity.
 */
export function registerEntity(rt: Runtime, host: MockHost, e: EntitySpec): boolean {
  const ok = rt.register(e.id, e.type, e.fields ?? {}, e.variables ?? {}, { ephemeral: !!e.ephemeral }).ok
  if (ok && e.ephemeral) host.ephemeral.set(e.id, e)
  return ok
}

export class MockHost implements HostProvider {
  readonly program: Program
  /** game-owned variable values set by the setup or written by dialogue */
  readonly values = new Map<string, JsonScalar>()
  /** canonical call key → result */
  readonly functions = new Map<string, JsonScalar>()
  /** game-owned variables dialogue wrote, with their latest value */
  readonly writes = new Map<string, JsonScalar>()
  // ── the host interaction log (spec §17): what a conformance transcript prints of the host ──
  /** every variable read through the host at least once, by name (per-entity ones as <entity id>.<name>) */
  readonly reads = new Set<string>()
  /** every function called at least once, by canonical key */
  readonly calls = new Set<string>()
  /** every variable write through the host, in order, with the declared type of what was written (if it is a variable) */
  readonly writeLog: [string, JsonScalar, TypeName | undefined][] = []
  readonly commands: CommandCall[] = []
  /** check node uid → outcome to impose through resolveCheck */
  readonly checks = new Map<Uid, string>()
  /** called for every command after it is recorded */
  onCommand?: (c: CommandCall) => void
  /** every dialogue close the runtime reported, in order */
  readonly closes: EndStep[] = []
  /** called for every close after it is recorded */
  onEnded?: (e: EndStep) => void

  /** the entities the runtime knows (authored and registered); the runner points this at its runtime's registry */
  entities: EntityView
  /** ephemeral entities the game has registered (host state: carried over a reload, re-registered into a fresh runtime) */
  readonly ephemeral = new Map<string, EntitySpec>()

  constructor(program: Program) {
    this.program = program
    this.entities = program.entities
  }

  private get view() {
    return { schema: this.program.schema, entities: this.entities }
  }

  getVariable(name: string): JsonScalar | undefined {
    return this.read(name, r => r.k === 'global')
  }

  getEntityVariable(entity: string, name: string): JsonScalar | undefined {
    return this.read(`${entity}.${name}`, r => r.k === 'entity')
  }

  setVariable(name: string, value: JsonScalar): void {
    this.write(name, value, r => r.k === 'global')
  }

  setEntityVariable(entity: string, name: string, value: JsonScalar): void {
    this.write(`${entity}.${name}`, value, r => r.k === 'entity')
  }

  /**
   * Strict: only a game-owned variable of the asked shape (global, or per-entity of a known entity)
   * is served; anything else is answered with no value, so a runtime that routes a dialogue-owned
   * variable to the host fails visibly. Every read is recorded, under the name asked.
   */
  private read(key: string, shape: (r: VarRef) => boolean): JsonScalar | undefined {
    this.reads.add(key)
    const r = varRef(this.view, key)
    if (!r || r.decl.owner !== 'game' || !shape(r)) return undefined
    if (this.values.has(key)) return this.values.get(key)
    if (r.decl.mock !== undefined) return r.decl.mock
    const zero = zeroValue(this.program.type(r.decl.type), this.program.schema)
    return zero ? toJson(zero) : undefined
  }

  /** Strict: only a game-owned read_write variable of the asked shape is written; every write is logged, in order. */
  private write(key: string, value: JsonScalar, shape: (r: VarRef) => boolean): void {
    const r = varRef(this.view, key)
    this.writeLog.push([key, value, r?.decl.type])
    if (!r || r.decl.owner !== 'game' || r.decl.access !== 'read_write' || !shape(r)) return
    this.values.set(key, value)
    this.writes.set(key, value)
  }

  callFunction(name: string, args: JsonScalar[]): JsonScalar | undefined {
    const key = this.callKey(name, args)
    this.calls.add(key ?? `${name}(?)`)
    const decl = this.program.schema.functions.get(name)?.decl
    if (!decl) return undefined
    if (key !== undefined && this.functions.has(key)) return this.functions.get(key)
    if (decl.mock !== undefined) {
      try {
        return toJson(evaluate(decl.mock, constEnv(this.program)))
      } catch (e) {
        if (!(e instanceof EvalFailure)) throw e
        return undefined
      }
    }
    const zero = zeroValue(this.program.type(decl.returns), this.program.schema)
    return zero ? toJson(zero) : undefined
  }

  command(call: CommandCall): void {
    this.commands.push(call)
    this.onCommand?.(call)
  }

  resolveCheck(req: CheckRequest): string | undefined {
    return this.checks.get(req.node)
  }

  ended(e: EndStep): void {
    this.closes.push(e)
    this.onEnded?.(e)
  }

  /** Mock a function result for a call written as source; false if the key is not a call of a declared function with literal arguments. */
  mockFunction(source: string, value: JsonScalar): boolean {
    const key = canonicalCall(this, source)
    if (key === undefined) return false
    this.functions.set(key, value)
    return true
  }

  /** The canonical key of a call (see the header); undefined if an argument does not fit its declared type. */
  callKey(name: string, args: JsonScalar[]): string | undefined {
    return functionCallKey(this.program.schema, this.entities, name, args)
  }

  /** An independent copy (for save/restore tests: the game's state is the game's to save). */
  clone(): MockHost {
    const m = new MockHost(this.program)
    for (const [k, v] of this.values) m.values.set(k, v)
    for (const [k, v] of this.functions) m.functions.set(k, v)
    for (const [k, v] of this.writes) m.writes.set(k, v)
    for (const k of this.reads) m.reads.add(k)
    for (const k of this.calls) m.calls.add(k)
    m.writeLog.push(...this.writeLog)
    for (const [k, v] of this.checks) m.checks.set(k, v)
    m.commands.push(...this.commands)
    for (const [k, v] of this.ephemeral) m.ephemeral.set(k, v)
    m.closes.push(...this.closes)
    return m
  }
}

/** A value as a literal in a call key; undefined for a float the printer refuses. */
/** What a canonical call key needs to know: the declared functions' argument types, enums and entity types. */
export interface CallKeySchema extends TypeSchema {
  functions: ReadonlyMap<string, { decl: { args?: readonly { name: string; type: string }[] } }>
}

/**
 * The canonical key of a call of declared function `name` with JSON-scalar arguments (each a literal of
 * its declared type: 'text', Enum.member, an entity id, a number as the value printer prints it), or
 * undefined when an argument does not fit. The one definition: the mock host keys calls with it, and
 * an editor keys a scenario's function mocks with it (from the project's schema, no pack needed).
 */
export function functionCallKey(schema: CallKeySchema, entities: EntityView, name: string, args: readonly JsonScalar[]): string | undefined {
  const params = schema.functions.get(name)?.decl.args ?? []
  const parts: string[] = []
  for (const [i, j] of args.entries()) {
    const ty = parseTypeName(params[i]?.type ?? '?', schema) ?? T.unknown
    const v = fromJson(ty, j, schema, entities)
    const lit = v ? literal(v) : undefined
    if (lit === undefined) return undefined
    parts.push(lit)
  }
  return `${name}(${parts.join(', ')})`
}

function literal(v: Value): string | undefined {
  switch (v.t) {
    case 'string': return `'${v.v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
    case 'enum': return `${v.e}.${v.v}`
    default: return formatValue(v)
  }
}

/**
 * The canonical key of a call written as source, like "greet(Rep.friend, 'hi')", or undefined when it
 * is not a call of a declared function whose arguments are literals (numbers, strings, bools,
 * Enum.member, entity ids, pc) of the declared types.
 */
export function canonicalCall(host: MockHost, source: string): string | undefined {
  const { program } = host
  const p = parseExpr(source)
  if (!p.ok || p.expr.k !== 'call' || !program.schema.functions.has(p.expr.callee)) return undefined
  const literalOf = (a: Expr): JsonScalar | undefined => {
    switch (a.k) {
      case 'number': return a.value
      case 'string': return a.value
      case 'bool': return a.value
      case 'unary': return a.op === 'neg' && a.operand.k === 'number' ? -a.operand.value : undefined
      case 'name': {
        if (a.name === 'pc') return program.entities.player ?? undefined
        if (program.entities.entries.has(a.name)) return a.name
        const [e, m, more] = a.name.split('.')
        return more === undefined && m !== undefined && program.enumIndex(e, m) >= 0 ? m : undefined
      }
      default: return undefined
    }
  }
  const args = p.expr.args.map(literalOf)
  if (args.some(a => a === undefined)) return undefined
  return host.callKey(p.expr.callee, args as JsonScalar[])
}

/** An environment for constant expressions (function mocks): literals, enum members and entities only. */
function constEnv(program: Program): EvalEnv {
  const none = (what: string) => (): never => { throw new EvalFailure('eval.unresolved', `a constant expression cannot read ${what}`) }
  return {
    entity: a => {
      if (a.k === 'pc' && program.entities.player) return program.entities.player
      if (a.k === 'entity' && program.entities.entries.has(a.id)) return a.id
      throw new EvalFailure('eval.unresolved', 'a constant expression names no such entity')
    },
    variable: none('variables'), entityVariable: none('variables'), field: none('fields'), param: none('params'),
    result: none('result'), local: none('locals'), call: none('functions'), rule: none('rules'), random: none('random'),
    count: () => 0,
    enumIndex: (e, m) => program.enumIndex(e, m),
  }
}

/**
 * Apply a setup to a fresh runtime and its mock host. Returns the keys that
 * could not be applied (undeclared names, values that do not fit, unknown
 * uids), so a caller can report them.
 */
export function applySetup(rt: Runtime, host: MockHost, setup: Setup): string[] {
  const problems: string[] = []
  // registered first, so variables, roles and memory keys may name them
  for (const e of setup.entities ?? []) if (!registerEntity(rt, host, e)) problems.push(e.id)
  for (const [key, value] of Object.entries(setup.variables ?? {})) {
    const r = varRef({ schema: rt.program.schema, entities: rt.entities }, key)
    if (r?.decl.owner === 'game') {
      if (fromJson(rt.program.type(r.decl.type), value, rt.program.schema, rt.entities)) host.values.set(r.key, value)
      else problems.push(key)
    } else if (!rt.setVariable(key, value)) problems.push(key)
  }
  for (const [call, value] of Object.entries(setup.functions ?? {})) if (!host.mockFunction(call, value)) problems.push(call)
  for (const key of setup.seen ?? []) {
    if (rt.program.checkMemoryKey(key, rt.entities) === 'ok') rt.markSeen(key)
    else problems.push(key)
  }
  return problems
}

/** A runtime and mock host in the setup's state. */
export function playtest(program: Program, setup: Setup = {}, opts: Omit<RuntimeOptions, 'host' | 'seed'> = {}): { rt: Runtime; host: MockHost; problems: string[] } {
  const host = new MockHost(program)
  const rt = new Runtime(program, { ...opts, host, seed: setup.seed ?? 1 })
  host.entities = rt.entities
  return { rt, host, problems: applySetup(rt, host, setup) }
}

/** A layout-file scenario as a setup and start options. */
export function scenarioStart(s: Scenario): { setup: Setup; start: StartOptions } {
  return {
    setup: {
      ...(s.seed !== undefined ? { seed: s.seed } : {}),
      ...(s.variables ? { variables: s.variables } : {}),
      ...(s.functions ? { functions: s.functions } : {}),
      ...(s.seen ? { seen: s.seen } : {}),
      ...(s.entities ? { entities: s.entities } : {}),
    },
    start: { ...(s.start ? { node: s.start } : {}), ...(s.partner ? { partner: s.partner } : {}), ...(s.roles ? { roles: s.roles } : {}) },
  }
}
