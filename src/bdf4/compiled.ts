/*
 * bdf4/compiled.ts — the compiled expression and text forms a pack carries
 * (spec §10.3.1). This file IS the porting contract for expressions: a
 * runtime evaluates these objects and nothing else — it never parses
 * expression source, resolves a name or infers a type.
 *
 * Every node is a JSON object tagged by `k`. Names were resolved at build
 * time (compile.ts) to an explicit kind, literals carry int vs float, and
 * every operator whose behaviour depends on static types says which
 * behaviour to use in its `type` member, so the evaluator (eval.ts) never
 * looks at a value to decide what an operator means.
 *
 *   literals      int float bool str enum
 *   entities      entity (an entity-id literal)  role  partner  pc  param (ref-typed)
 *   state         var game entity_var entity_game field param result local
 *   builtins      seen count random random_int
 *   functions     call (a game function, through the host)  rule (a rule, by the runtime)
 *   operators     not neg add sub mul div mod concat eq ne lt le gt ge and or cond
 *
 * A root expression (the value of a `when`, an argument, …) may carry `src`,
 * its source, in packs built with { debug: true }; runtimes must ignore it.
 *
 * Texts compile to a list of parts: literal runs, value parts, `#`, and
 * plural / select parts whose cases are maps from key to parts.
 */

import type { Memory } from './types'

export type { Memory }

/** An expression that names an entity; evaluates to a ref value (an entity id). */
export type CEntity =
  /** an entity id written literally */
  | { k: 'entity'; id: string }
  /** a role of the current conversation, bound by the caller or start() */
  | { k: 'role'; name: string }
  /** the entity the conversation is with */
  | { k: 'partner' }
  /** the entity flagged as the player */
  | { k: 'pc' }
  /** a param of a ref:<EntityType> type: the entity it is bound to (in a conversation, or a rule's argument) */
  | { k: 'param'; name: string }

export type CExpr =
  | { k: 'int'; v: number }
  | { k: 'float'; v: number }
  | { k: 'bool'; v: boolean }
  | { k: 'str'; v: string }
  /** an enum member; `index` is its position in the declaration (the order ordered enums compare by) */
  | { k: 'enum'; enum: string; member: string; index: number }
  | CEntity
  /** a dialogue-owned global variable */
  | { k: 'var'; name: string }
  /** a game-owned global variable, read through the host */
  | { k: 'game'; name: string }
  /** a dialogue-owned per-entity variable of the entity `of` evaluates to */
  | { k: 'entity_var'; of: CEntity; name: string }
  /** a game-owned per-entity variable, read through the host as "<entity id>.<name>" */
  | { k: 'entity_game'; of: CEntity; name: string }
  /** an entity field of the entity `of` evaluates to */
  | { k: 'field'; of: CEntity; name: string }
  /** a param of the current conversation (its default when unbound) */
  | { k: 'param'; name: string }
  /** the result of the Call the current node follows */
  | { k: 'result' }
  /** a check model's own names: roll (int), input and difficulty (float) */
  | { k: 'local'; name: 'roll' | 'input' | 'difficulty' }
  /** count(uid) > 0 / count(uid); `memory` is the owning conversation's memory mode */
  | { k: 'seen' | 'count'; uid: string; memory: Memory }
  /** random(): a float in [0, 1), one draw */
  | { k: 'random' }
  /** random(min, max): an int in [min, max], one draw */
  | { k: 'random_int'; min: CExpr; max: CExpr }
  /** a declared (game) function; args positional, in declaration order */
  | { k: 'call'; fn: string; args: CExpr[] }
  /** a rule (§9.3), evaluated by the runtime in its own scope; args positional, in declaration order */
  | { k: 'rule'; name: string; args: CExpr[] }
  | { k: 'not'; a: CExpr }
  /** arithmetic in the static result type: int truncates toward zero, float converts both sides */
  | { k: 'neg'; type: NumType; a: CExpr }
  | { k: 'add' | 'sub' | 'mul' | 'div' | 'mod'; type: NumType; a: CExpr; b: CExpr }
  /** string + string */
  | { k: 'concat'; a: CExpr; b: CExpr }
  /** numbers compare numerically across int and float; other values by kind and value */
  | { k: 'eq' | 'ne'; a: CExpr; b: CExpr }
  /** ordering of two numbers, or of two members of one ordered enum by declaration index */
  | { k: 'lt' | 'le' | 'gt' | 'ge'; type: 'number' | 'enum'; a: CExpr; b: CExpr }
  /** short-circuit */
  | { k: 'and' | 'or'; a: CExpr; b: CExpr }
  /** evaluates only the branch taken */
  | { k: 'cond'; test: CExpr; then: CExpr; else: CExpr }

export type NumType = 'int' | 'float'

/** What a set action writes. */
export type CTarget = Extract<CExpr, { k: 'var' | 'game' | 'entity_var' | 'entity_game' }>

/** A root expression: what an expression member of a pack holds. */
export type CRoot = CExpr & { src?: string }

export type CTextPart =
  | { k: 'lit'; v: string }
  /** a placeholder's value, printed (§10.6) */
  | { k: 'value'; e: CExpr }
  /** `#`: the number of the innermost plural */
  | { k: 'hash' }
  /** cases keyed by =N / plural category (plural) or enum member / string (select); `other` always present */
  | { k: 'plural' | 'select'; e: CExpr; cases: Record<string, CTextPart[]> }

/** A compiled line text, as a string table holds it. */
export interface CText {
  parts: CTextPart[]
  /** the source text, in debug packs only; runtimes must ignore it */
  src?: string
}
