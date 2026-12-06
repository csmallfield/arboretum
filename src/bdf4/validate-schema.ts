/*
 * bdf4/validate-schema.ts — checks on declarations (schema/) and the entities
 * (entities/), and on project-wide name clashes.
 *
 * Per-conversation names (roles, params) are checked with the conversation
 * in validate-conversation.ts; the clash rule itself is shared: a declared
 * name is ambiguous when, ignoring the declaration, it would still resolve
 * as something else (scope.ts resolveName).
 */

import { at, diag, place, type Diagnostic } from './diagnostics'
import { globalScope, type Project } from './model'
import { BUILTIN_FUNCTIONS, RESERVED_NAMES } from './names'
import { assignable, parseTypeName, resolveName, T, tyName, tyOf, type EntityView, type SchemaView, type Ty } from './scope'
import { checkExpr } from './typecheck'
import type { ArgDecl, EntityDecl, VariableDecl } from './types'
import { checkValue, compareBindings } from './values'

const ROLL_RE = /^[1-9]\d*d[1-9]\d*(?:[+-]\d+)?$/

export function validateSchema(project: Project): Diagnostic[] {
  const out: Diagnostic[] = []
  const { schema, entities } = project

  /** report a type name that names nothing */
  const typeName = (name: string, file: string, path: string): Ty => {
    const t = parseTypeName(name, schema)
    if (!t) out.push(diag('ref.unknown_type', `"${name}" is not a type (bool, int, float, string, an enum, or ref:<entity type>)`, { file, path }))
    return t ?? T.unknown
  }

  /** an ordered list of { name, type }: each type names something, each name once (`what` names the owner) */
  const args = (list: readonly ArgDecl[] | undefined, file: string, path: string, what: string) => {
    const seen = new Set<string>()
    ;(list ?? []).forEach((a, i) => {
      const p = at(at(path, 'args'), i)
      typeName(a.type, file, at(p, 'type'))
      if (seen.has(a.name)) out.push(diag('decl.duplicate', `${what} declares argument "${a.name}" twice`, { file, path: at(p, 'name') }))
      seen.add(a.name)
    })
  }

  const variable = (d: VariableDecl, file: string, path: string) => {
    const ty = typeName(d.type, file, at(path, 'type'))
    const game = d.owner === 'game'
    const misplaced = (member: string, why: string) => out.push(diag('struct.misplaced_member', `"${member}" ${why}`, { file, path: at(path, member) }))
    if (game && d.scope !== undefined) misplaced('scope', 'applies only to dialogue-owned variables; the game decides how long its own state lives')
    if (game && d.default !== undefined) misplaced('default', 'applies only to dialogue-owned variables; use "mock" for a game-owned variable\'s Playtest value')
    if (!game && d.access !== undefined) misplaced('access', 'applies only to game-owned variables; dialogue-owned variables are always writable')
    if (!game && d.mock !== undefined) misplaced('mock', 'applies only to game-owned variables; use "default"')
    for (const member of ['default', 'mock'] as const) {
      const v = d[member]
      if (v === undefined) continue
      const problem = checkValue(ty, v, schema, entities)
      if (problem) out.push(place(problem, { file, path: at(path, member) }))
    }
  }

  // enums
  for (const [name, { decl, file, path }] of schema.enums) {
    if (RESERVED_NAMES.has(name)) out.push(diag('name.reserved', `"${name}" is reserved and cannot name an enum`, { file, path }))
    const seen = new Set<string>()
    decl.members.forEach((m, i) => {
      if (seen.has(m)) out.push(diag('decl.duplicate', `enum ${name} lists "${m}" twice`, { file, path: at(at(path, 'members'), i) }))
      seen.add(m)
    })
  }

  // tag namespaces
  for (const [ns, { decl, file, path }] of schema.tags) {
    const seen = new Set<string>()
    decl.forEach((t, i) => {
      if (seen.has(t)) out.push(diag('decl.duplicate', `tag namespace ${ns} lists "${t}" twice`, { file, path: at(path, i) }))
      seen.add(t)
    })
  }

  // variables
  const scope = globalScope(project)
  for (const [name, { decl, file, path }] of schema.variables) {
    variable(decl, file, path)
    const head = name.split('.')[0]
    if (RESERVED_NAMES.has(head)) {
      out.push(diag('name.reserved', `"${head}" is reserved, so "${name}" cannot be a variable name`, { file, path }))
      continue
    }
    const other = resolveName(name, scope, { skipVariables: true })
    if (other.k !== 'error') out.push(diag('name.ambiguous', `variable "${name}" also reads as ${describeResolution(other.k)}`, { file, path }))
  }

  // functions
  for (const [name, { decl, file, path }] of schema.functions) {
    if (BUILTIN_FUNCTIONS.has(name)) out.push(diag('name.reserved', `${name}() is a builtin function and cannot be declared`, { file, path }))
    args(decl.args, file, path, `${name}()`)
    const ret = typeName(decl.returns, file, at(path, 'returns'))
    if (decl.mock !== undefined) {
      const r = checkExpr(decl.mock, scope)
      const p = at(path, 'mock')
      for (const d of r.diagnostics) out.push(place(d, { file, path: p }))
      if (r.diagnostics.length === 0 && !assignable(ret, r.type)) out.push(diag('type.mismatch', `mock is ${tyName(r.type)} but ${name}() returns ${tyName(ret)}`, { file, path: p }))
    }
  }

  // commands
  for (const [name, { decl, file, path }] of schema.commands) args(decl.args, file, path, `command ${name}`)

  // check models
  for (const [name, { decl, file, path }] of schema.checkModels) {
    if (decl.roll !== undefined && !ROLL_RE.test(decl.roll)) out.push(diag('check.bad_roll', `"${decl.roll}" is not dice notation like 1d20 or 2d6+1`, { file, path: at(path, 'roll') }))
    const seen = new Set<string>()
    decl.outcomes.forEach((o, i) => {
      if (seen.has(o)) out.push(diag('decl.duplicate', `check model ${name} lists outcome "${o}" twice`, { file, path: at(at(path, 'outcomes'), i) }))
      seen.add(o)
    })
    for (const member of ['pass', 'fail'] as const) {
      const o = decl[member]
      if (o !== undefined && !seen.has(o)) out.push(diag('check.unknown_outcome', `"${o}" is not one of ${name}'s outcomes`, { file, path: at(path, member) }))
      if (o === undefined && decl.outcomes.length > 2) out.push(diag('struct.missing_member', `a model with more than two outcomes must name its "${member}" outcome`, { file, path }))
    }
    const locals = new Map<string, Ty>([['input', T.float], ['difficulty', T.float]])
    if (decl.roll !== undefined) locals.set('roll', T.int)
    const modelScope = globalScope(project, locals)
    const condition = (src: string, p: string) => {
      const r = checkExpr(src, modelScope)
      for (const d of r.diagnostics) out.push(place(d, { file, path: p }))
      if (r.type.k !== 'unknown' && r.type.k !== 'bool') out.push(diag('type.not_bool', `must be bool, found ${tyName(r.type)}`, { file, path: p }))
    }
    condition(decl.compare, at(path, 'compare'))
    for (const [outcome, src] of Object.entries(decl.auto ?? {})) {
      const p = at(at(path, 'auto'), outcome)
      if (!seen.has(outcome)) out.push(diag('check.unknown_outcome', `"${outcome}" is not one of ${name}'s outcomes`, { file, path: p }))
      condition(src, p)
    }
  }

  // entity types
  for (const [name, { decl, file, path }] of schema.types) {
    if (RESERVED_NAMES.has(name)) out.push(diag('name.reserved', `"${name}" is reserved and cannot name an entity type`, { file, path }))
    if (entities.entries.has(name)) out.push(diag('name.ambiguous', `"${name}" is both an entity type and an entity id`, { file, path }))
    for (const [field, t] of Object.entries(decl.fields ?? {})) typeName(t, file, at(at(path, 'fields'), field))
    for (const [v, d] of Object.entries(decl.variables ?? {})) {
      const p = at(at(path, 'variables'), v)
      variable(d, file, p)
      if (decl.fields?.[v] !== undefined) out.push(diag('name.ambiguous', `${name} has both a field and a variable named "${v}"`, { file, path: p }))
    }
  }

  // entities
  const players: { id: string; file: string; path: string }[] = []
  for (const [id, { decl, file, path }] of entities.entries) {
    if (RESERVED_NAMES.has(id)) out.push(diag('name.reserved', `"${id}" is reserved and cannot be an entity id`, { file, path }))
    if (schema.enums.has(id)) out.push(diag('name.ambiguous', `"${id}" is both an entity id and an enum`, { file, path }))
    if (decl.player) players.push({ id, file, path })
    checkEntityBody(decl, file, path, schema, entities, out)
  }
  if (players.length === 0) {
    const file = [...entities.entries.values()][0]?.file ?? 'project.json'
    out.push(diag('entity.player_count', 'no entity is flagged "player": true', { file }))
  }
  for (const extra of players.slice(1)) {
    out.push(diag('entity.player_count', `"${extra.id}" is flagged as the player, but so is "${players[0].id}"`, { file: extra.file, path: extra.path }))
  }

  return out
}

/**
 * An entity's type, fields and per-entity variable overrides against its declared type — the same
 * rules for an authored entity and for one a scenario registers at run time (validate-layout.ts).
 */
export function checkEntityBody(decl: Pick<EntityDecl, 'type' | 'fields' | 'variables'>, file: string, path: string, schema: SchemaView, entities: EntityView, out: Diagnostic[]): void {
  const type = schema.types.get(decl.type)?.decl
  if (!type) { out.push(diag('ref.unknown_type', `entity type "${decl.type}" is not declared`, { file, path: at(path, 'type') })); return }
  const fields = type.fields ?? {}
  const given = decl.fields ?? {}
  const b = compareBindings(Object.keys(given), Object.keys(fields), Object.keys(fields))
  for (const f of b.missing) out.push(diag('binding.missing', `${decl.type} field "${f}" is not given`, { file, path }))
  for (const f of b.unknown) out.push(diag('binding.unknown', `${decl.type} has no field "${f}"`, { file, path: at(at(path, 'fields'), f) }))
  for (const [f, v] of Object.entries(given)) {
    if (fields[f] === undefined) continue
    const problem = checkValue(tyOf(fields[f], schema), v, schema, entities)
    if (problem) out.push(place(problem, { file, path: at(at(path, 'fields'), f) }))
  }
  // per-entity variable overrides: declared on the type, dialogue-owned, a value of its type
  for (const [name, v] of Object.entries(decl.variables ?? {})) {
    const p = at(at(path, 'variables'), name)
    const pv = type.variables?.[name]
    if (!pv) { out.push(diag('entity.unknown_variable', `${decl.type} declares no per-entity variable "${name}"`, { file, path: p })); continue }
    if (pv.owner === 'game') { out.push(diag('struct.misplaced_member', `"${name}" is game-owned; the game supplies its value, so an entity cannot set it`, { file, path: p })); continue }
    const problem = checkValue(tyOf(pv.type, schema), v, schema, entities)
    if (problem) out.push(place(problem, { file, path: p }))
  }
}

export function describeResolution(k: string): string {
  switch (k) {
    case 'enum_member': return 'an enum member'
    case 'entity': return 'an entity'
    case 'entity_variable': return 'a per-entity variable'
    case 'entity_field': return 'an entity field'
    case 'param': return 'a param'
    case 'result': return 'result'
    default: return k
  }
}
