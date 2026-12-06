/*
 * bdf4/names.ts — what counts as a name, and which names are reserved.
 *
 * Declared names appear inside expressions and text, so the identifier rule
 * here is the same one the expression tokenizer uses: the tokenizer imports
 * IDENT_SOURCE from this file rather than restating it.
 *
 *   identifier          [A-Za-z_][A-Za-z0-9_]*, not a keyword
 *   dotted identifier   identifiers joined by '.', for variable names
 *
 * Reserved names have a meaning of their own in expressions and may not be
 * declared as entity ids, roles, params, enums, entity types or variable heads.
 */

export const IDENT_SOURCE = '[A-Za-z_][A-Za-z0-9_]*'
const IDENT_RE = new RegExp(`^${IDENT_SOURCE}$`)
const DOTTED_RE = new RegExp(`^${IDENT_SOURCE}(?:\\.${IDENT_SOURCE})*$`)

/** Words with a meaning in the expression grammar. */
export const KEYWORDS: ReadonlySet<string> = new Set(['and', 'or', 'not', 'true', 'false'])

/** Entity and context words resolved by the runtime, not declared. */
export const RESERVED_NAMES: ReadonlySet<string> = new Set(['pc', 'partner', 'result'])

/** Functions BDF itself provides. */
export const BUILTIN_FUNCTIONS: ReadonlySet<string> = new Set(['seen', 'count', 'random'])

export function isIdent(s: string): boolean {
  return IDENT_RE.test(s) && !KEYWORDS.has(s)
}

export function isDottedIdent(s: string): boolean {
  return DOTTED_RE.test(s) && s.split('.').every(seg => !KEYWORDS.has(seg))
}
