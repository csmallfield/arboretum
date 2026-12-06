/*
 * bdf4/shapes.ts — the structure of every object kind, defined once.
 *
 * Each object kind is a list of members in CANONICAL ORDER. The same list
 * drives three things, so they can never drift apart:
 *
 *   - structure.ts   which members are allowed, required, and their JSON type
 *   - format.ts      the key order of the canonical writer
 *   - load.ts        the format.not_canonical check (it compares a file with
 *                    what format.ts would write)
 *
 * Canonical key order rule, applied to every kind:
 *
 *   identity  (format, version, uid, type, include)
 *   gate      (when, once, if_unavailable)
 *   content   (speaker, text, options, model, target, … per kind)
 *   actions   (do)
 *   routing   (next, otherwise, cases, outcomes, target of a jump)
 *   notes     (tags, note, doc — always last)
 *
 * Members whose keys are user names (variables, entries, a command's args, …)
 * are maps, and a map is semantically unordered: the canonical writer orders
 * its keys by declaration order where the keys name the members of an ordered
 * declaration (a command action's args: the command's `args`; a Check's
 * `outcomes` and a model's `auto`: the model's `outcomes`), otherwise in
 * ascending code-point order (format.ts). Anything whose order is meaning is
 * an array: the args of functions and commands and the params of rules are
 * lists of { name, type }.
 *
 * A compile-time check (`members<T>()`) fails the build if a descriptor and
 * its interface in types.ts list different members.
 */

import type {
  Action, ArgDecl, Backdrop, CallNode, Case, EntityDecl, EntitiesFile, EntityTypeDecl, CheckModelDecl, CheckNode,
  ChoiceNode, CommandDecl, ConversationFile, Dispatch, DoNode, EndNode, EnumDecl, FunctionDecl,
  IncludeRow, JumpNode, LayoutFile, LayoutNote, LineNode, NodeType, Option, OptionRow, ParamDecl, Position,
  ProjectFile, RuleDecl, RulesFile, Scenario, ScenarioEntity, SchemaFile, SelectNode, StringsFile, Translation, VariableDecl, Variant,
} from './types'
import type { UidKind } from './uid'

export type Field =
  | { readonly k: 'string' }
  | { readonly k: 'bool' }
  | { readonly k: 'int' }
  | { readonly k: 'number' }
  /** a JSON string, number or boolean (defaults, mocks, scenario values) */
  | { readonly k: 'scalar' }
  /** a string that must be an identifier (enum members, outcome names) */
  | { readonly k: 'ident' }
  /** the identity uid of the object it sits on */
  | { readonly k: 'uid'; readonly kind: UidKind }
  | { readonly k: 'oneOf'; readonly values: readonly string[] }
  | { readonly k: 'array'; readonly of: Field; readonly nonEmpty?: boolean }
  /**
   * user-keyed object; keys: identifiers, dotted identifiers, authored entity ids (identifiers; ':' is
   * reserved for runtime ids), state keys (a dotted name, or <runtime id>.<variable> for an entity a
   * scenario registers), or anything. `order` names the ordered declaration its keys follow in
   * canonical form (else ascending): the action's command args, the Check's model's outcomes, the
   * model's own outcomes.
   */
  | { readonly k: 'map'; readonly of: Field; readonly keys: 'ident' | 'dotted' | 'entity_id' | 'state_key' | 'any'; readonly nonEmpty?: boolean; readonly order?: MapOrder }
  | { readonly k: 'shape'; readonly shape: ShapeName }
  /** a node, discriminated by its `type` member */
  | { readonly k: 'node' }
  /** a Choice row: an include row when it has `include`, else an option */
  | { readonly k: 'option' }

export type MapOrder = 'command_args' | 'model_outcomes' | 'own_outcomes'

export interface Member {
  readonly name: string
  readonly field: Field
  readonly required?: boolean
}

// ── compile-time agreement between descriptors and types.ts ──

type MemberNames<M extends readonly Member[]> = M[number]['name']
type RequiredNames<M extends readonly Member[]> = Extract<M[number], { required: true }>['name']
type RequiredKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? never : K }[keyof T]
type KeyCheck<T, M extends readonly Member[]> =
  [Exclude<keyof T, MemberNames<M>>] extends [never]
    ? [Exclude<MemberNames<M>, keyof T>] extends [never]
      ? [Exclude<RequiredKeys<T>, RequiredNames<M>> | Exclude<RequiredNames<M>, RequiredKeys<T>>] extends [never]
        ? unknown
        : { requiredDiffers: Exclude<RequiredKeys<T>, RequiredNames<M>> | Exclude<RequiredNames<M>, RequiredKeys<T>> }
      : { extraMembers: Exclude<MemberNames<M>, keyof T> }
    : { missingMembers: Exclude<keyof T, MemberNames<M>> }

/** Declares the member list of interface T; fails to compile if the names or their required-ness differ. */
function members<T>() {
  return <const M extends readonly Member[]>(list: M & KeyCheck<T, M>): readonly Member[] => list
}

// ── reusable fields and members ──

const STRING = { k: 'string' } as const
const BOOL = { k: 'bool' } as const
const INT = { k: 'int' } as const
const NUMBER = { k: 'number' } as const
const SCALAR = { k: 'scalar' } as const
const STRINGS = { k: 'array', of: STRING } as const
const TYPE_MAP = { k: 'map', of: STRING, keys: 'ident' } as const
const EXPR_MAP = { k: 'map', of: STRING, keys: 'ident' } as const
const ARGS = { k: 'array', of: { k: 'shape', shape: 'arg' } } as const
const ACTIONS = { k: 'array', of: { k: 'shape', shape: 'action' } } as const

const FORMAT = { name: 'format', field: STRING, required: true } as const
const VERSION = { name: 'version', field: STRING, required: true } as const
const WHEN = { name: 'when', field: STRING } as const
const DO = { name: 'do', field: ACTIONS } as const
const NEXT = { name: 'next', field: STRING } as const
const TAGS = { name: 'tags', field: STRINGS } as const
const NOTE = { name: 'note', field: STRING } as const
const DOC = { name: 'doc', field: STRING } as const
const PICK = { name: 'pick', field: { k: 'oneOf', values: ['first', 'sequence', 'cycle', 'shuffle', 'random'] } } as const

const NODE_UID = { name: 'uid', field: { k: 'uid', kind: 'n' }, required: true } as const
const LINE_UID = { name: 'uid', field: { k: 'uid', kind: 'l' }, required: true } as const
const ROW_UID = { name: 'uid', field: { k: 'uid', kind: 'k' }, required: true } as const
const BOARD_UID = { name: 'uid', field: { k: 'uid', kind: 'b' }, required: true } as const
const nodeType = <T extends NodeType>(t: T) => ({ name: 'type', field: { k: 'oneOf', values: [t] }, required: true }) as const

// ── node kinds ──

const NODE_SHAPES = {
  line: members<LineNode>()([
    NODE_UID, nodeType('line'), WHEN,
    { name: 'speaker', field: STRING, required: true }, PICK,
    { name: 'variants', field: { k: 'array', of: { k: 'shape', shape: 'variant' }, nonEmpty: true }, required: true },
    DO, NEXT, TAGS, NOTE,
  ]),
  choice: members<ChoiceNode>()([
    NODE_UID, nodeType('choice'), WHEN,
    { name: 'options', field: { k: 'array', of: { k: 'option' }, nonEmpty: true }, required: true },
    DO, { name: 'otherwise', field: STRING }, TAGS, NOTE,
  ]),
  do: members<DoNode>()([
    NODE_UID, nodeType('do'), WHEN,
    { name: 'do', field: ACTIONS, required: true },
    NEXT, TAGS, NOTE,
  ]),
  select: members<SelectNode>()([
    NODE_UID, nodeType('select'), WHEN,
    DO, PICK, { name: 'cases', field: { k: 'array', of: { k: 'shape', shape: 'case' }, nonEmpty: true }, required: true },
    TAGS, NOTE,
  ]),
  check: members<CheckNode>()([
    NODE_UID, nodeType('check'), WHEN,
    { name: 'model', field: STRING, required: true },
    { name: 'input', field: STRING, required: true },
    { name: 'difficulty', field: STRING, required: true },
    { name: 'retry', field: { k: 'oneOf', values: ['never', 'always', 'after_change'] } },
    DO, { name: 'outcomes', field: { k: 'map', of: STRING, keys: 'ident', order: 'model_outcomes' } }, TAGS, NOTE,
  ]),
  call: members<CallNode>()([
    NODE_UID, nodeType('call'), WHEN,
    { name: 'target', field: STRING, required: true }, { name: 'entry', field: STRING }, { name: 'args', field: EXPR_MAP },
    { name: 'partner', field: STRING },
    DO, NEXT, TAGS, NOTE,
  ]),
  jump: members<JumpNode>()([
    NODE_UID, nodeType('jump'), WHEN,
    DO, { name: 'target', field: STRING, required: true }, { name: 'entry', field: STRING }, { name: 'args', field: EXPR_MAP },
    { name: 'partner', field: STRING },
    TAGS, NOTE,
  ]),
  end: members<EndNode>()([
    NODE_UID, nodeType('end'), WHEN,
    { name: 'result', field: STRING },
    DO, TAGS, NOTE,
  ]),
} as const satisfies Record<NodeType, readonly Member[]>

/** The eight node types, in the order the spec lists them. */
export const NODE_TYPES = Object.keys(NODE_SHAPES) as NodeType[]

// ── every other kind ──

export type ShapeName =
  | 'project' | 'schema' | 'enum' | 'variable' | 'function' | 'command' | 'arg' | 'check_model' | 'entity_type'
  | 'entities' | 'entity' | 'conversation' | 'param' | 'dispatch' | 'variant' | 'option' | 'include'
  | 'case' | 'action' | 'layout' | 'position' | 'backdrop' | 'layout_note' | 'scenario' | 'scenario_entity' | 'rules' | 'rule'
  | 'strings' | 'translation'

export const SHAPES: Record<ShapeName, readonly Member[]> = {
  project: members<ProjectFile>()([
    FORMAT, VERSION, { name: 'name', field: STRING, required: true },
    { name: 'source_locale', field: STRING, required: true }, { name: 'locales', field: STRINGS }, NOTE,
  ]),
  schema: members<SchemaFile>()([
    FORMAT, VERSION,
    { name: 'enums', field: { k: 'map', of: { k: 'shape', shape: 'enum' }, keys: 'ident' } },
    { name: 'variables', field: { k: 'map', of: { k: 'shape', shape: 'variable' }, keys: 'dotted' } },
    { name: 'functions', field: { k: 'map', of: { k: 'shape', shape: 'function' }, keys: 'ident' } },
    { name: 'commands', field: { k: 'map', of: { k: 'shape', shape: 'command' }, keys: 'ident' } },
    { name: 'check_models', field: { k: 'map', of: { k: 'shape', shape: 'check_model' }, keys: 'ident' } },
    { name: 'types', field: { k: 'map', of: { k: 'shape', shape: 'entity_type' }, keys: 'ident' } },
    { name: 'tags', field: { k: 'map', of: { k: 'array', of: { k: 'ident' }, nonEmpty: true }, keys: 'ident' } },
  ]),
  enum: members<EnumDecl>()([
    { name: 'members', field: { k: 'array', of: { k: 'ident' }, nonEmpty: true }, required: true },
    { name: 'ordered', field: BOOL }, DOC,
  ]),
  variable: members<VariableDecl>()([
    { name: 'type', field: STRING, required: true },
    { name: 'owner', field: { k: 'oneOf', values: ['dialogue', 'game'] } },
    { name: 'access', field: { k: 'oneOf', values: ['read', 'read_write'] } },
    { name: 'scope', field: { k: 'oneOf', values: ['save', 'run'] } },
    { name: 'default', field: SCALAR }, { name: 'mock', field: SCALAR }, DOC,
  ]),
  function: members<FunctionDecl>()([
    { name: 'args', field: ARGS }, { name: 'returns', field: STRING, required: true },
    { name: 'mock', field: STRING }, DOC,
  ]),
  command: members<CommandDecl>()([
    { name: 'args', field: ARGS }, { name: 'blocking', field: BOOL }, DOC,
  ]),
  arg: members<ArgDecl>()([
    { name: 'name', field: { k: 'ident' }, required: true }, { name: 'type', field: STRING, required: true }, DOC,
  ]),
  check_model: members<CheckModelDecl>()([
    { name: 'roll', field: STRING }, { name: 'compare', field: STRING, required: true },
    { name: 'outcomes', field: { k: 'array', of: { k: 'ident' }, nonEmpty: true }, required: true },
    { name: 'pass', field: STRING }, { name: 'fail', field: STRING },
    { name: 'auto', field: { k: 'map', of: STRING, keys: 'ident', order: 'own_outcomes' } }, DOC,
  ]),
  entity_type: members<EntityTypeDecl>()([
    { name: 'speaks', field: BOOL }, { name: 'fields', field: TYPE_MAP },
    { name: 'variables', field: { k: 'map', of: { k: 'shape', shape: 'variable' }, keys: 'ident' } }, DOC,
  ]),
  entities: members<EntitiesFile>()([
    FORMAT, VERSION,
    { name: 'entities', field: { k: 'map', of: { k: 'shape', shape: 'entity' }, keys: 'entity_id' }, required: true },
  ]),
  entity: members<EntityDecl>()([
    { name: 'type', field: STRING, required: true }, { name: 'player', field: BOOL },
    { name: 'fields', field: { k: 'map', of: SCALAR, keys: 'ident' } },
    { name: 'variables', field: { k: 'map', of: SCALAR, keys: 'ident' } }, NOTE,
  ]),
  conversation: members<ConversationFile>()([
    FORMAT, VERSION, { name: 'uid', field: { k: 'uid', kind: 'c' }, required: true },
    { name: 'title', field: STRING },
    { name: 'kind', field: { k: 'oneOf', values: ['scene', 'topic', 'bark', 'logic'] } },
    { name: 'partner', field: STRING },
    { name: 'memory', field: { k: 'oneOf', values: ['global', 'per_partner'] } },
    { name: 'interrupt', field: { k: 'oneOf', values: ['abandon', 'suspend', 'never'] } },
    { name: 'on_resume', field: STRING },
    { name: 'roles', field: TYPE_MAP },
    { name: 'params', field: { k: 'map', of: { k: 'shape', shape: 'param' }, keys: 'ident' } },
    { name: 'dispatch', field: { k: 'shape', shape: 'dispatch' } },
    { name: 'entries', field: { k: 'map', of: STRING, keys: 'ident' }, required: true },
    { name: 'nodes', field: { k: 'array', of: { k: 'node' } }, required: true },
  ]),
  param: members<ParamDecl>()([
    { name: 'type', field: STRING, required: true }, { name: 'default', field: SCALAR }, DOC,
  ]),
  dispatch: members<Dispatch>()([
    { name: 'entity', field: STRING },
    { name: 'tags', field: { k: 'array', of: STRING, nonEmpty: true }, required: true },
    WHEN, { name: 'priority', field: INT },
  ]),
  variant: members<Variant>()([
    LINE_UID, WHEN, { name: 'text', field: STRING, required: true },
    { name: 'direction', field: STRING }, { name: 'context', field: STRING }, TAGS, NOTE,
  ]),
  option: members<Option>()([
    LINE_UID, WHEN, { name: 'once', field: BOOL },
    { name: 'if_unavailable', field: { k: 'oneOf', values: ['hide', 'lock'] } },
    { name: 'text', field: STRING, required: true },
    { name: 'direction', field: STRING }, { name: 'context', field: STRING },
    DO, NEXT, TAGS, NOTE,
  ]),
  include: members<IncludeRow>()([
    ROW_UID, { name: 'include', field: STRING, required: true }, WHEN, NOTE,
  ]),
  case: members<Case>()([
    ROW_UID, WHEN, { name: 'weight', field: NUMBER }, NEXT, NOTE,
  ]),
  action: members<Action>()([
    { name: 'set', field: STRING },
    { name: 'op', field: { k: 'oneOf', values: ['=', '+=', '-=', '*=', '/='] } },
    { name: 'to', field: STRING },
    { name: 'cmd', field: STRING }, { name: 'args', field: { k: 'map', of: STRING, keys: 'ident', order: 'command_args' } },
    { name: 'wait', field: BOOL }, { name: 'at', field: { k: 'oneOf', values: ['end'] } },
  ]),
  layout: members<LayoutFile>()([
    FORMAT, VERSION,
    { name: 'positions', field: { k: 'map', of: { k: 'shape', shape: 'position' }, keys: 'any' } },
    { name: 'collapsed', field: STRINGS },
    { name: 'backdrops', field: { k: 'array', of: { k: 'shape', shape: 'backdrop' } } },
    { name: 'notes', field: { k: 'array', of: { k: 'shape', shape: 'layout_note' } } },
    { name: 'scenarios', field: { k: 'array', of: { k: 'shape', shape: 'scenario' } } },
  ]),
  position: members<Position>()([
    { name: 'x', field: NUMBER, required: true }, { name: 'y', field: NUMBER, required: true },
  ]),
  backdrop: members<Backdrop>()([
    BOARD_UID, { name: 'title', field: STRING },
    { name: 'x', field: NUMBER, required: true }, { name: 'y', field: NUMBER, required: true },
    { name: 'w', field: NUMBER, required: true }, { name: 'h', field: NUMBER, required: true },
    { name: 'color', field: STRING },
  ]),
  layout_note: members<LayoutNote>()([
    BOARD_UID, { name: 'text', field: STRING, required: true },
    { name: 'x', field: NUMBER, required: true }, { name: 'y', field: NUMBER, required: true },
  ]),
  strings: members<StringsFile>()([
    FORMAT, VERSION,
    { name: 'strings', field: { k: 'map', of: { k: 'shape', shape: 'translation' }, keys: 'any' }, required: true },
  ]),
  translation: members<Translation>()([
    { name: 'text', field: STRING, required: true }, { name: 'source_rev', field: STRING, required: true }, NOTE,
  ]),
  rules: members<RulesFile>()([
    FORMAT, VERSION,
    { name: 'rules', field: { k: 'map', of: { k: 'shape', shape: 'rule' }, keys: 'dotted' }, required: true },
  ]),
  rule: members<RuleDecl>()([
    { name: 'params', field: ARGS }, { name: 'returns', field: STRING, required: true },
    { name: 'expr', field: STRING, required: true }, DOC,
  ]),
  scenario: members<Scenario>()([
    { name: 'uid', field: { k: 'uid', kind: 's' }, required: true }, { name: 'title', field: STRING },
    { name: 'start', field: STRING }, { name: 'partner', field: STRING },
    { name: 'roles', field: { k: 'map', of: STRING, keys: 'ident' } },
    { name: 'variables', field: { k: 'map', of: SCALAR, keys: 'state_key' } },
    { name: 'functions', field: { k: 'map', of: SCALAR, keys: 'any' } },
    { name: 'seen', field: STRINGS }, { name: 'seed', field: INT },
    { name: 'entities', field: { k: 'array', of: { k: 'shape', shape: 'scenario_entity' } } }, NOTE,
  ]),
  scenario_entity: members<ScenarioEntity>()([
    { name: 'id', field: STRING, required: true }, { name: 'type', field: STRING, required: true },
    { name: 'fields', field: { k: 'map', of: SCALAR, keys: 'ident' } },
    { name: 'variables', field: { k: 'map', of: SCALAR, keys: 'ident' } },
    { name: 'ephemeral', field: BOOL },
  ]),
}

/** Member list of a node of the given type, or undefined for an unknown type. */
export function nodeMembers(type: unknown): readonly Member[] | undefined {
  return typeof type === 'string' && Object.hasOwn(NODE_SHAPES, type) ? NODE_SHAPES[type as NodeType] : undefined
}

/** Which shape a Choice row uses. */
export function optionShape(row: object): ShapeName {
  return Object.hasOwn(row, 'include') ? 'include' : 'option'
}

/** A Choice row is an option unless it has `include` (both carry a uid: l_ for an option, k_ for an include row). */
export function isOption(row: OptionRow): row is Option {
  return !Object.hasOwn(row, 'include')
}
