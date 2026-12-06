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
 *   actors        actor (a cast-id literal)  role  partner  pc
 *   state         var game actor_var actor_game field param result local
 *   builtins      seen count random random_int
 *   functions     call
 *   operators     not neg add sub mul div mod concat eq ne lt le gt ge and or cond
 *
 * A root expression (the value of a `when`, an argument, …) may carry `src`,
 * its source, in packs built with { debug: true }; runtimes must ignore it.
 *
 * Texts compile to a list of parts: literal runs, value parts, `#`, and
 * plural / select parts whose cases are maps from key to parts.
 */

/** How a conversation remembers counts, once, checks and picks (§10.7). */
export type Memory = 'global' | 'per_partner'

/** An expression that names an actor; evaluates to a ref value (a cast id). */
export type CActor =
  /** a cast id written literally */
  | { k: 'actor'; id: string }
  /** a role of the current conversation, bound by the caller or start() */
  | { k: 'role'; name: string }
  /** the actor the conversation is with */
  | { k: 'partner' }
  /** the cast entry flagged as the player */
  | { k: 'pc' }

export type CExpr =
  | { k: 'int'; v: number }
  | { k: 'float'; v: number }
  | { k: 'bool'; v: boolean }
  | { k: 'str'; v: string }
  /** an enum member; `index` is its position in the declaration (the order ordered enums compare by) */
  | { k: 'enum'; enum: string; member: string; index: number }
  | CActor
  /** a dialogue-owned global variable */
  | { k: 'var'; name: string }
  /** a game-owned global variable, read through the host */
  | { k: 'game'; name: string }
  /** a dialogue-owned per-actor variable of the actor `of` evaluates to */
  | { k: 'actor_var'; of: CActor; name: string }
  /** a game-owned per-actor variable, read through the host as "<cast id>.<name>" */
  | { k: 'actor_game'; of: CActor; name: string }
  /** a cast field of the actor `of` evaluates to */
  | { k: 'field'; of: CActor; name: string }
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
export type CTarget = Extract<CExpr, { k: 'var' | 'game' | 'actor_var' | 'actor_game' }>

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
