/*
 * bdf4/ty.ts — value types, type names and the declaration views, shared by
 * the authoring side (type checker, validator, compiler) and the runtime.
 *
 * Nothing here resolves names or parses expressions: the runtime imports
 * this module, while the name resolver (scope.ts), the parser (expr.ts) and
 * the type checker (typecheck.ts) are authoring-only (spec §10.3: a pack
 * carries resolved, compiled expressions; a runtime never parses).
 *
 *   Ty            bool | int | float | string | enum <name> | ref <entity type> | unknown
 *   parseTypeName "int", "Rep", "ref:Character" → Ty (null when it names nothing)
 *   TypeSchema    the enums and entity types a type name is read against
 *   SchemaView    every declaration of a loaded project, with where it came from
 *   EntityView      entities and the player
 */

import type { EntityDecl, EntityTypeDecl, CheckModelDecl, CommandDecl, EnumDecl, FunctionDecl, RuleDecl, TypeName, VariableDecl } from './types'

// ───────────────────────── value types ─────────────────────────

export type Ty =
  | { k: 'bool' } | { k: 'int' } | { k: 'float' } | { k: 'string' }
  | { k: 'enum'; name: string }
  | { k: 'ref'; entityType: string }
  /** the type of something already reported as broken; never reported again */
  | { k: 'unknown' }

export const T = {
  bool: { k: 'bool' } as Ty,
  int: { k: 'int' } as Ty,
  float: { k: 'float' } as Ty,
  string: { k: 'string' } as Ty,
  unknown: { k: 'unknown' } as Ty,
}

export function tyName(t: Ty): string {
  if (t.k === 'enum') return t.name
  if (t.k === 'ref') return `ref:${t.entityType}`
  return t.k === 'unknown' ? '?' : t.k
}

export const isNumeric = (t: Ty) => t.k === 'int' || t.k === 'float'

export function sameTy(a: Ty, b: Ty): boolean {
  if (a.k !== b.k) return false
  if (a.k === 'enum') return a.name === (b as { name: string }).name
  if (a.k === 'ref') return a.entityType === (b as { entityType: string }).entityType
  return true
}

/** May a value of type `from` be stored where `to` is expected? Only int → float widens. */
export function assignable(to: Ty, from: Ty): boolean {
  if (to.k === 'unknown' || from.k === 'unknown') return true
  if (to.k === 'float' && from.k === 'int') return true
  return sameTy(to, from)
}

// ───────────────────────── declarations seen by resolution ─────────────────────────

/** A declaration with where it came from. */
export interface Declared<T> { decl: T; file: string; path: string }

/** What a type name is read against: declared enums and entity types (a project's or a pack's). */
export interface TypeSchema {
  enums: ReadonlyMap<string, Declared<EnumDecl>>
  types: ReadonlyMap<string, Declared<EntityTypeDecl>>
}

export interface SchemaView extends TypeSchema {
  variables: ReadonlyMap<string, Declared<VariableDecl>>
  functions: ReadonlyMap<string, Declared<FunctionDecl>>
  commands: ReadonlyMap<string, Declared<CommandDecl>>
  checkModels: ReadonlyMap<string, Declared<CheckModelDecl>>
  /** tag namespace → its tags */
  tags: ReadonlyMap<string, Declared<string[]>>
  /** rules (rules/ files), in the function namespace */
  rules: ReadonlyMap<string, Declared<RuleDecl>>
}

export interface EntityView {
  entries: ReadonlyMap<string, Declared<EntityDecl>>
  /** the id of the (first) entity flagged as player */
  player: string | null
}

/** Parse a type name against the schema. null when it names nothing. */
export function parseTypeName(name: TypeName, schema: TypeSchema): Ty | null {
  switch (name) {
    case 'bool': return T.bool
    case 'int': return T.int
    case 'float': return T.float
    case 'string': return T.string
  }
  if (name.startsWith('ref:')) {
    const entityType = name.slice(4)
    return schema.types.has(entityType) ? { k: 'ref', entityType } : null
  }
  return schema.enums.has(name) ? { k: 'enum', name } : null
}

/** parseTypeName, with broken names typed unknown (they are reported where declared). */
export function tyOf(name: TypeName, schema: TypeSchema): Ty {
  return parseTypeName(name, schema) ?? T.unknown
}

/** A declared argument or param: functions, commands and rules list them in order (spec §6.3, §6.4, §9.3). */
export interface NamedType { name: string; type: TypeName }

/** The declared type of a named argument in such a list, or undefined. */
export function argType(args: readonly NamedType[] | undefined, name: string): TypeName | undefined {
  return args?.find(a => a.name === name)?.type
}
