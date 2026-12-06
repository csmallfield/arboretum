/*
 * bdf4/scope.ts — value types and name resolution.
 *
 * Expressions, text placeholders, set targets and Line speakers all name
 * things the same way, so they all resolve through resolveName() here. The
 * rule (recorded in spec §16):
 *
 *   0. Enum.member            two segments whose head is a declared enum
 *   a. a declared variable    the exact dotted name (flag.met, quest.ledger.stage)
 *   b. an entity reference     head is an entity id, a role, `partner`, `pc` or a
 *                             param of a ref:<EntityType> type:
 *                               head alone       → the entity (type ref:<EntityType>)
 *                               head.var         → a per-entity variable (writable)
 *                               head.field       → an entity-type field (read-only)
 *   c. a param                of the current conversation
 *   d. result                 only where a Call has just returned
 *   (check models also see their locals: roll, input, difficulty)
 *
 * A declaration that would make a name resolvable two ways is reported by
 * the validator as name.ambiguous, so the order above only decides which
 * meaning the error message mentions.
 */

import type { LocalDiag } from './diagnostics'
import { T, tyOf, type EntityView, type SchemaView, type Ty } from './ty'
import type { VariableDecl } from './types'

export { assignable, isNumeric, parseTypeName, sameTy, T, tyName, tyOf } from './ty'
export type { EntityView, Declared, SchemaView, Ty, TypeSchema } from './ty'

// ───────────────────────── scope ─────────────────────────

export interface Scope {
  schema: SchemaView
  entities: EntityView
  /** role → entity type */
  roles: ReadonlyMap<string, string>
  params: ReadonlyMap<string, Ty>
  /** entity type of `partner` (the entity the conversation is with) as the conversation declares it; null: not declared */
  partner: string | null
  /** whether `result` is readable here (directly after a Call) */
  result: boolean
  /** extra names, e.g. roll/input/difficulty inside a check model */
  locals?: ReadonlyMap<string, Ty>
  /** does a line or node uid exist (for seen/count)? */
  hasUid?: (uid: string) => boolean
  /** the conversation owning a uid: its memory mode and partner type (for seen/count of per-partner memory) */
  uidOwner?: (uid: string) => { memory: 'global' | 'per_partner'; partner: string | null } | undefined
}

export type Resolution =
  | { k: 'enum_member'; enumName: string; member: string; type: Ty }
  | { k: 'variable'; name: string; decl: VariableDecl; type: Ty; writable: boolean }
  | { k: 'entity'; entity: string; entityType: string; type: Ty }
  | { k: 'entity_variable'; entity: string; entityType: string; variable: string; decl: VariableDecl; type: Ty; writable: boolean }
  | { k: 'entity_field'; entity: string; entityType: string; field: string; type: Ty }
  | { k: 'param'; name: string; type: Ty }
  | { k: 'result'; type: Ty }
  | { k: 'local'; name: string; type: Ty }
  | { k: 'error'; diag: LocalDiag }

export function isWritableVariable(d: VariableDecl): boolean {
  return (d.owner ?? 'dialogue') === 'dialogue' || d.access === 'read_write'
}

/**
 * The entity type an entity head names: a role, an entity id, `pc`, `partner`, or a param of a
 * ref:<EntityType> type (in a conversation or a rule).
 * undefined when `head` is not an entity; null for `partner` without a known type.
 */
export function entityHeadType(head: string, scope: Scope): string | null | undefined {
  const role = scope.roles.get(head)
  if (role !== undefined) return role
  const entry = scope.entities.entries.get(head)
  if (entry) return entry.decl.type
  if (head === 'pc') return scope.entities.player ? scope.entities.entries.get(scope.entities.player)?.decl.type : undefined
  if (head === 'partner') return scope.partner
  const param = scope.params.get(head)
  if (param?.k === 'ref') return param.entityType
  return undefined
}

export interface ResolveOptions {
  /** skip rule (a); used to detect variables that shadow another meaning */
  skipVariables?: boolean
}

export function resolveName(name: string, scope: Scope, opts: ResolveOptions = {}): Resolution {
  const segs = name.split('.')
  const head = segs[0]
  const err = (code: LocalDiag['code'], message: string): Resolution => ({ k: 'error', diag: { code, message } })

  const en = scope.schema.enums.get(head)
  if (en && segs.length === 2) {
    if (!en.decl.members.includes(segs[1])) return err('enum.unknown_member', `enum ${head} has no member "${segs[1]}"`)
    return { k: 'enum_member', enumName: head, member: segs[1], type: { k: 'enum', name: head } }
  }

  if (!opts.skipVariables) {
    const v = scope.schema.variables.get(name)
    if (v) return { k: 'variable', name, decl: v.decl, type: tyOf(v.decl.type, scope.schema), writable: isWritableVariable(v.decl) }
  }

  const entityType = entityHeadType(head, scope)
  if (entityType === null) return err('name.unknown', `"partner" is unknown here: the conversation declares no "partner": "ref:<CastType>"`)
  if (entityType !== undefined) {
    if (segs.length === 1) return { k: 'entity', entity: head, entityType, type: { k: 'ref', entityType } }
    const ct = scope.schema.types.get(entityType)?.decl
    // an undeclared entity type is reported where the entity is declared; do not cascade
    if (segs.length === 2 && !ct) return { k: 'entity_field', entity: head, entityType, field: segs[1], type: T.unknown }
    if (segs.length === 2 && ct) {
      const member = segs[1]
      const pv = ct.variables?.[member]
      if (pv) return { k: 'entity_variable', entity: head, entityType, variable: member, decl: pv, type: tyOf(pv.type, scope.schema), writable: isWritableVariable(pv) }
      const field = ct.fields?.[member]
      if (field !== undefined) return { k: 'entity_field', entity: head, entityType, field: member, type: tyOf(field, scope.schema) }
    }
    return err('name.unknown', `${entityType} has no variable or field "${segs.slice(1).join('.')}" (in "${name}")`)
  }

  if (segs.length === 1) {
    const p = scope.params.get(name)
    if (p) return { k: 'param', name, type: p }
    const local = scope.locals?.get(name)
    if (local) return { k: 'local', name, type: local }
    if (name === 'result') {
      return scope.result ? { k: 'result', type: T.string } : err('name.unknown', '"result" is only readable in the node a Call continues to')
    }
  }
  return err('name.unknown', `unknown name "${name}"`)
}

/** The type a resolution carries (unknown for errors). */
export function resolutionType(r: Resolution): Ty {
  return r.k === 'error' ? T.unknown : r.type
}
