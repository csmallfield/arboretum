/*
 * bdf4/diagnostics.ts — the diagnostic catalog and the Diagnostic shape.
 *
 * Every problem the loader or validator can report has a stable code listed
 * here exactly once, with its severity and a one-line description. Severity
 * lives only in this table: code that reports a problem names the code and
 * the catalog supplies the severity, so the two can never disagree. Editors,
 * the CLI and tests can rely on codes; messages are for humans and may change.
 *
 * A test asserts that every code in the catalog is produced by at least one
 * negative fixture (examples/negative/) and that nothing outside the catalog
 * is ever produced.
 */

export type Severity = 'error' | 'warning' | 'info'

interface CatalogEntry { readonly severity: Severity; readonly description: string }

export const CATALOG = {
  // ── files and JSON ──
  'json.syntax': { severity: 'error', description: 'The file is not valid JSON.' },
  'json.duplicate_key': { severity: 'error', description: 'An object names the same key twice; all but the last are lost.' },
  'file.missing_project': { severity: 'error', description: 'The project has no project.json at its root.' },
  'file.misplaced': { severity: 'warning', description: 'A BDF file sits outside the folder its kind belongs in, so it is not loaded.' },
  'file.orphan_layout': { severity: 'warning', description: 'A layout file has no sibling conversation file.' },
  'format.version': { severity: 'error', description: 'A file does not declare "format": "bdf" and "version": "0.4".' },
  'format.not_canonical': { severity: 'info', description: 'A file is valid but not in canonical form; formatting it would change its bytes.' },

  // ── structure ──
  'struct.missing_member': { severity: 'error', description: 'A required member is absent.' },
  'struct.unknown_member': { severity: 'error', description: 'A member is not part of this object kind.' },
  'struct.wrong_type': { severity: 'error', description: 'A member has the wrong JSON type or a value outside its allowed set.' },
  'struct.unknown_node_type': { severity: 'error', description: 'A node has a type that is not one of the eight node types.' },
  'struct.empty_collection': { severity: 'error', description: 'A collection that must have at least one element is empty.' },
  'struct.misplaced_member': { severity: 'error', description: 'A member is valid on this object kind but not in this combination.' },

  // ── identity ──
  'uid.bad_format': { severity: 'error', description: 'A uid does not have the right prefix and 10 Crockford base32 characters.' },
  'uid.duplicate': { severity: 'error', description: 'A uid is used more than once in the project.' },
  'entry.missing_start': { severity: 'error', description: 'A conversation has no "start" entry.' },

  // ── declarations and names ──
  'decl.duplicate': { severity: 'error', description: 'A name is declared twice (across schema or entities files, or within one list).' },
  'decl.bad_name': { severity: 'error', description: 'A declared name is not a valid identifier (or dotted identifier, for variables).' },
  'name.unknown': { severity: 'error', description: 'A name in an expression, text or set target does not resolve.' },
  'name.ambiguous': { severity: 'error', description: 'Two declarations make the same name resolvable in two ways.' },
  'name.reserved': { severity: 'error', description: 'A declaration uses a reserved name (pc, partner, result, or a builtin function).' },
  'enum.unknown_member': { severity: 'error', description: 'A value names a member its enum does not have.' },

  // ── references ──
  'ref.unknown_type': { severity: 'error', description: 'A type name is not bool, int, float, string, a declared enum, or ref:<declared entity type>.' },
  'ref.unknown_node': { severity: 'error', description: 'A node reference does not resolve within the conversation.' },
  'ref.unknown_conversation': { severity: 'error', description: 'A call, jump or include target is not a conversation address.' },
  'ref.unknown_entry': { severity: 'error', description: 'A call or jump names an entry its target does not declare.' },
  'ref.unknown_speaker': { severity: 'error', description: 'A Line speaker is not an entity id, a role, partner or pc.' },
  'ref.not_a_speaker': { severity: 'error', description: 'A Line speaker resolves to an entity whose entity type cannot speak.' },
  'ref.unknown_command': { severity: 'error', description: 'An action runs a command the schema does not declare.' },
  'ref.unknown_function': { severity: 'error', description: 'An expression calls a function that is neither declared nor builtin.' },
  'ref.unknown_check_model': { severity: 'error', description: 'A Check names a model the schema does not declare.' },
  'ref.unknown_uid': { severity: 'error', description: 'seen()/count() or a scenario names a line or node uid that does not exist.' },
  'ref.unknown_entity': { severity: 'error', description: 'A dispatch entity, scenario role or ref value is not an entity id (or entity type, for dispatch).' },
  'entity.bad_id': { severity: 'error', description: 'An authored entity id contains ":", which is reserved for entities registered at runtime; or an entity a scenario registers has an id without one.' },
  'entity.player_count': { severity: 'error', description: 'Exactly one entity must be flagged as the player.' },
  'entity.unknown_variable': { severity: 'error', description: 'An entity overrides a variable its entity type does not declare per entity.' },

  // ── types ──
  'type.mismatch': { severity: 'error', description: 'A value or expression has a type that does not fit where it is used.' },
  'type.not_bool': { severity: 'error', description: 'A when, dispatch when or check-model condition is not bool.' },
  'type.unordered_compare': { severity: 'error', description: '< <= > >= used on something other than numbers or an ordered enum.' },
  'type.not_writable': { severity: 'error', description: 'A set target is read-only (game variable with read access, entity field, param, result).' },
  'type.bad_operator': { severity: 'error', description: 'A set operator is not valid for the target type.' },
  'type.arity': { severity: 'error', description: 'A function is called with the wrong number of arguments.' },
  'literal.out_of_range': { severity: 'error', description: 'An int literal (in an expression, a JSON value or an integer member) is outside ±(2^53 − 1), or a number literal is not finite.' },
  'expr.syntax': { severity: 'error', description: 'An expression does not parse.' },
  'expr.assignment': { severity: 'error', description: 'An expression contains an assignment operator; assignments belong in set actions.' },
  'binding.missing': { severity: 'error', description: 'A required command argument, call parameter or role, or entity field is not given.' },
  'binding.unknown': { severity: 'error', description: 'A command argument, call argument, entity field or scenario role is not declared.' },

  // ── checks, actions, includes ──
  'check.outcomes_mismatch': { severity: 'error', description: 'A Check node\'s outcomes are not exactly its model\'s outcomes.' },
  'check.unknown_outcome': { severity: 'error', description: 'A check model\'s auto, pass or fail names an outcome it does not list.' },
  'check.bad_roll': { severity: 'error', description: 'A check model\'s roll is not dice notation like 1d20 or 2d6+1.' },
  'action.kind': { severity: 'error', description: 'An action must have exactly one of set or cmd.' },
  'action.wait_ignored': { severity: 'warning', description: 'wait is given on a command that is not blocking, so it has no effect.' },
  'include.not_choice': { severity: 'error', description: 'An include target\'s start entry is not a Choice node.' },
  'include.nested': { severity: 'error', description: 'An included Choice itself contains include rows.' },
  'include.unbindable': { severity: 'error', description: 'An include target has roles or required params, which an include cannot bind.' },
  'include.not_topic': { severity: 'error', description: 'An include targets a conversation that is not of kind topic.' },

  // ── partner and dispatch ──
  'partner.missing': { severity: 'error', description: 'A Call, Jump or include enters a conversation that declares a partner from one that declares none to pass on.' },
  'partner.mismatch': { severity: 'error', description: 'A dispatch entity, or a partner passed on by a Call, Jump or include, is not of the declared partner type.' },
  'dispatch.kind': { severity: 'error', description: 'A topic or logic conversation has a dispatch block; only scenes and barks are dispatched.' },

  // ── logic graphs ──
  'logic.content': { severity: 'error', description: 'A logic conversation contains a Line or a Choice; a logic graph has no content.' },
  'logic.blocking': { severity: 'error', description: 'A logic conversation runs a blocking command without wait: false; a logic graph has no one to wait for.' },
  'logic.target': { severity: 'error', description: 'A logic conversation calls or jumps to a conversation that is not a logic graph.' },

  // ── memory ──
  'memory.needs_partner': { severity: 'error', description: 'Per-partner memory is used with no partner declared: a per_partner conversation without a partner, or seen()/count() of a per-partner uid where no partner is declared.' },
  'memory.bad_key': { severity: 'error', description: 'A scenario seen key does not fit its uid\'s memory: uid@<entity id> is only for a uid of a per_partner conversation, which needs it.' },

  // ── flow ──
  'flow.missing_next': { severity: 'error', description: 'A node or row lacks the routing it needs; endings must be explicit.' },
  'flow.gate_without_default': { severity: 'error', description: 'A node has a when but no default output to continue through when skipped.' },
  'flow.soft_lock': { severity: 'error', description: 'A Choice has no otherwise and no option that is always open.' },
  'flow.no_default_case': { severity: 'warning', description: 'A first-pick Select has no case without a when.' },
  'flow.unreachable': { severity: 'warning', description: 'A node cannot be reached from any entry.' },
  'flow.contentless_cycle': { severity: 'error', description: 'A cycle passes through no Line, Choice or Call, so it would spin forever.' },
  'flow.empty_when': { severity: 'warning', description: 'A Select case has an empty condition (an editor creates the first case of a new Select this way): the case is never taken until a condition is written.' },
  'flow.empty_do': { severity: 'warning', description: 'A Do node has no actions, so it only passes flow on (an editor creates one empty; add an action or remove it).' },
  'flow.weight_ignored': { severity: 'warning', description: 'A case has a weight but its Select does not pick at random.' },
  'flow.choice_in_bark': { severity: 'warning', description: 'A bark conversation contains a Choice, which a bark cannot present (the bark ends there).' },
  'flow.blocking_in_bark': { severity: 'warning', description: 'A bark conversation runs a blocking command (without wait: false), which a bark cannot wait for (the bark ends there).' },
  'option.redundant_once': { severity: 'info', description: 'A once option also gates on seen() of itself, which once already implies.' },

  // ── text ──
  'text.unbalanced': { severity: 'error', description: 'Text has an unmatched { or }.' },
  'text.syntax': { severity: 'error', description: 'A text placeholder is malformed (empty, or an unknown form). A bad expression inside one is expr.syntax.' },
  'text.plural_not_numeric': { severity: 'error', description: 'A plural placeholder\'s expression is not a number.' },
  'text.select_bad_type': { severity: 'error', description: 'A select placeholder\'s expression is not an enum or a string.' },
  'text.missing_other': { severity: 'error', description: 'A plural or select placeholder has no other case.' },
  'text.unknown_select_key': { severity: 'error', description: 'A select key is not a member of the value\'s enum.' },

  // ── interruptions ──
  'interrupt.resume_ignored': { severity: 'warning', description: 'A conversation names an on_resume entry, but its interrupt policy is not suspend, so it is never played.' },

  // ── rules ──
  'rule.recursive': { severity: 'error', description: 'A rule calls itself, directly or through other rules.' },

  // ── tags ──
  'tag.unknown': { severity: 'error', description: 'A tag is not declared: dispatch tags must be bare members of the dispatch namespace; every other tag must be <namespace>:<tag> with both declared.' },

  // ── layout ──
  'layout.unknown_uid': { severity: 'warning', description: 'A layout file refers to a node or scenario uid the conversation does not have.' },
  'locale.unknown': { severity: 'warning', description: 'A strings file is in a locale folder that project.json does not list in `locales`.' },
  'locale.orphan_file': { severity: 'warning', description: 'A strings file mirrors no conversation (it was renamed or deleted without its translations).' },
  'locale.orphan': { severity: 'warning', description: 'A translation names a uid that is not a line of its conversation (the line was deleted).' },
  'locale.stale': { severity: 'info', description: 'The source text of a line changed since it was translated (its source_rev no longer matches): the translation and any recording need review.' },
  'locale.missing': { severity: 'info', description: 'A strings file lacks translations of some of its conversation\'s lines (one diagnostic per file, with the count; a conversation with no strings file in a locale is simply untranslated).' },
  'layout.bad_color': { severity: 'error', description: 'A backdrop\'s color is not one of the swatch names (a name, never a CSS colour).' },
  'scenario.no_partner': { severity: 'warning', description: 'A scenario of a conversation that declares a partner names none, so it cannot be played as written.' },
} as const satisfies Record<string, CatalogEntry>

export type DiagnosticCode = keyof typeof CATALOG

export const DIAGNOSTIC_CODES = Object.keys(CATALOG) as DiagnosticCode[]

/** A character range inside a string member (an expression or a text). */
export interface Span { start: number; end: number }

export interface Diagnostic {
  severity: Severity
  code: DiagnosticCode
  message: string
  /** project-relative POSIX path of the file the problem is in */
  file: string
  /** uid of the node, line, conversation or scenario concerned, when there is one */
  uid?: string
  /** JSON-path-like location inside the file, e.g. nodes[3].variants[0].when */
  path?: string
  /** 1-based position in the file, for JSON syntax problems */
  line?: number
  column?: number
  /** range inside the string member at `path` (expressions, text) */
  span?: Span
}

/** A problem found inside one string (expression or text) before it is placed in a file. */
export interface LocalDiag { code: DiagnosticCode; message: string; span?: Span }

export interface Where { file: string; uid?: string; path?: string; line?: number; column?: number; span?: Span }

export function diag(code: DiagnosticCode, message: string, where: Where): Diagnostic {
  const d: Diagnostic = { severity: CATALOG[code].severity, code, message, file: where.file }
  if (where.uid !== undefined) d.uid = where.uid
  if (where.path !== undefined && where.path !== '') d.path = where.path
  if (where.line !== undefined) d.line = where.line
  if (where.column !== undefined) d.column = where.column
  if (where.span !== undefined) d.span = where.span
  return d
}

/** Lift a LocalDiag into a Diagnostic at a file location. */
export function place(local: LocalDiag, where: Where): Diagnostic {
  return diag(local.code, local.message, { ...where, span: local.span })
}

const SIMPLE_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Extend a JSON-path-like location: `a.b`, `a[3]`, `a["flag.met"]`. */
export function at(base: string, key: string | number): string {
  if (typeof key === 'number') return `${base}[${key}]`
  if (SIMPLE_KEY.test(key)) return base ? `${base}.${key}` : key
  return `${base}[${JSON.stringify(key)}]`
}

export function hasErrors(diags: readonly Diagnostic[]): boolean {
  return diags.some(d => d.severity === 'error')
}
