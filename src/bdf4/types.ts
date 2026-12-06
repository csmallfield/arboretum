/*
 * bdf4/types.ts — TypeScript shapes of every BDF 0.4 source file.
 *
 * These describe files as they are on disk, after the loader has checked
 * their structure (shapes.ts). Strings that hold expressions are typed
 * `ExprSrc`, strings that hold player-visible text `TextSrc`, and strings
 * that hold a type name `TypeName`, so a reader can tell what each string
 * means without consulting the spec.
 *
 * The member list of each interface is mirrored, in canonical order, by a
 * descriptor in shapes.ts; a compile-time check there fails the build if the
 * two ever differ.
 */

/** A uid: c_/n_/l_/s_/k_/b_ + 10 Crockford base32 characters (uid.ts). */
export type Uid = string
/** Source of an expression (§9.1), e.g. "quest.stage >= Stage.active". */
export type ExprSrc = string
/** Player-visible text with {name} and ICU plural/select placeholders (§9.2). */
export type TextSrc = string
/** bool | int | float | string | <EnumName> | ref:<CastType> */
export type TypeName = string
/** A JSON literal used for defaults, mocks, entity fields and scenario values. */
export type JsonScalar = string | number | boolean

export interface FileHeader {
  format: string
  version: string
}

// ───────────────────────── project.json ─────────────────────────

export interface ProjectFile extends FileHeader {
  name: string
  source_locale: string
  locales?: string[]
  note?: string
}

// ───────────────────────── schema/*.schema.json ─────────────────────────

export interface SchemaFile extends FileHeader {
  enums?: Record<string, EnumDecl>
  variables?: Record<string, VariableDecl>
  functions?: Record<string, FunctionDecl>
  commands?: Record<string, CommandDecl>
  check_models?: Record<string, CheckModelDecl>
  types?: Record<string, EntityTypeDecl>
  /** namespace → its tags (§6.7): a tag is written <namespace>:<tag>, except the bare dispatch tags of dispatch.tags */
  tags?: Record<string, string[]>
}

export interface EnumDecl {
  members: string[]
  ordered?: boolean
  doc?: string
}

export type VariableOwner = 'dialogue' | 'game'
export type VariableAccess = 'read' | 'read_write'
export type VariableScope = 'save' | 'run'

export interface VariableDecl {
  type: TypeName
  /** dialogue (default): BDF stores it; game: the engine stores it */
  owner?: VariableOwner
  /** game-owned only; default read */
  access?: VariableAccess
  /** dialogue-owned only; default save. run: reset when a dialogue starts at top level and when it closes */
  scope?: VariableScope
  /** dialogue-owned only; falls back to the type's zero value */
  default?: JsonScalar
  /** game-owned only: the value Playtest uses when no scenario sets it */
  mock?: JsonScalar
  doc?: string
}

/**
 * A declared argument (of a function or a command) or a rule's param. These lists are arrays because
 * their order is meaning: positional calls bind by it, commands deliver their arguments in it.
 */
export interface ArgDecl {
  name: string
  type: TypeName
  doc?: string
}

export interface FunctionDecl {
  /** positional, in declaration order */
  args?: ArgDecl[]
  returns: TypeName
  /** constant expression Playtest returns when no scenario mocks the call */
  mock?: ExprSrc
  doc?: string
}

export interface CommandDecl {
  /** in declaration order: the order arguments are evaluated, delivered, printed and saved in */
  args?: ArgDecl[]
  /** whether dialogue waits for it by default; default false */
  blocking?: boolean
  doc?: string
}

export interface CheckModelDecl {
  /** dice notation, e.g. 1d20 or 2d6+1; makes `roll` available */
  roll?: string
  /** bool expression over roll, input and difficulty */
  compare: ExprSrc
  outcomes: string[]
  /** outcome taken when compare is true; default outcomes[0] (required with more than two outcomes) */
  pass?: string
  /** outcome taken when compare is false; default the last outcome (required with more than two outcomes) */
  fail?: string
  /** outcome → bool expression; tried in outcome order before compare */
  auto?: Record<string, ExprSrc>
  doc?: string
}

export interface EntityTypeDecl {
  /** entries of this type may be Line speakers */
  speaks?: boolean
  fields?: Record<string, TypeName>
  /** per-entity variables, addressed as <entity>.<name> */
  variables?: Record<string, VariableDecl>
  doc?: string
}

// ───────────────────────── rules/**/*.rules.json ─────────────────────────

export interface RulesFile extends FileHeader {
  /** rule name (a dotted identifier, in the function namespace) → rule */
  rules: Record<string, RuleDecl>
}

/** A named, typed expression (§9.3), callable from any expression as name(args…) and by the host through evaluate(). */
export interface RuleDecl {
  /** positional, in declaration order */
  params?: ArgDecl[]
  returns: TypeName
  expr: ExprSrc
  doc?: string
}

// ───────────────────────── entities/*.entities.json ─────────────────────────

export interface EntitiesFile extends FileHeader {
  entities: Record<string, EntityDecl>
}

export interface EntityDecl {
  type: string
  player?: boolean
  fields?: Record<string, JsonScalar>
  /** this entity's starting values for per-entity variables of its type (dialogue-owned only) */
  variables?: Record<string, JsonScalar>
  note?: string
}

// ───────────────────────── dialogue/**/*.conv.json ─────────────────────────

export type ConversationKind = 'scene' | 'topic' | 'bark' | 'logic'
export type Memory = 'global' | 'per_partner'
export type InterruptPolicy = 'abandon' | 'suspend' | 'never'

export interface ConversationFile extends FileHeader {
  uid: Uid
  title?: string
  kind?: ConversationKind
  /** ref:<CastType> of the entity the conversation is with; required to use `partner` (§7) */
  partner?: TypeName
  /** global (default): counts, once, checks and picks are remembered once; per_partner: per partner entity (§10.7) */
  memory?: Memory
  /** what interrupt() does while this is the outermost conversation of the running dialogue (§10.11); default abandon */
  interrupt?: InterruptPolicy
  /** an entry played as a call when a suspended dialogue resumes, before its resting step is presented again */
  on_resume?: string
  /** role name → ref:<CastType> */
  roles?: Record<string, TypeName>
  params?: Record<string, ParamDecl>
  dispatch?: Dispatch
  entries: Record<string, Uid>
  nodes: Node[]
}

export interface ParamDecl {
  type: TypeName
  default?: JsonScalar
  doc?: string
}

export interface Dispatch {
  /** an entity id, an entity type, or absent for any entity */
  entity?: string
  tags: string[]
  when?: ExprSrc
  priority?: number
}

export type NodeType = 'line' | 'choice' | 'do' | 'select' | 'check' | 'call' | 'jump' | 'end'
export type Pick = 'first' | 'sequence' | 'cycle' | 'shuffle' | 'random'

interface NodeBase {
  uid: Uid
  when?: ExprSrc
  do?: Action[]
  tags?: string[]
  note?: string
}

export interface LineNode extends NodeBase {
  type: 'line'
  speaker: string
  pick?: Pick
  variants: Variant[]
  next?: Uid
}

export interface Variant {
  uid: Uid
  when?: ExprSrc
  text: TextSrc
  direction?: string
  context?: string
  tags?: string[]
  note?: string
}

export interface ChoiceNode extends NodeBase {
  type: 'choice'
  options: OptionRow[]
  otherwise?: Uid
}

export type OptionRow = Option | IncludeRow

export interface Option {
  uid: Uid
  when?: ExprSrc
  once?: boolean
  if_unavailable?: 'hide' | 'lock'
  text: TextSrc
  direction?: string
  context?: string
  do?: Action[]
  next?: Uid
  tags?: string[]
  note?: string
}

export interface IncludeRow {
  /** the row's identity (k_), so selection, diagnostics and layout survive reordering */
  uid: Uid
  /** conversation address whose start Choice's options are spliced in */
  include: string
  when?: ExprSrc
  note?: string
}

export interface DoNode extends NodeBase {
  type: 'do'
  do: Action[]
  next?: Uid
}

export interface SelectNode extends NodeBase {
  type: 'select'
  pick?: Pick
  cases: Case[]
}

export interface Case {
  /** the case's identity (k_), so selection, wires and diagnostics follow it when cases are reordered */
  uid: Uid
  when?: ExprSrc
  weight?: number
  next?: Uid
  note?: string
}

export type Retry = 'never' | 'always' | 'after_change'

export interface CheckNode extends NodeBase {
  type: 'check'
  model: string
  input: ExprSrc
  difficulty: ExprSrc
  retry?: Retry
  /** outcome name → node uid; keys exactly the model's outcomes */
  outcomes?: Record<string, Uid>
}

export interface CallNode extends NodeBase {
  type: 'call'
  target: string
  entry?: string
  /** param or role name → expression */
  args?: Record<string, ExprSrc>
  /** an entity to hand the callee as its partner (default: the caller's partner) */
  partner?: ExprSrc
  next?: Uid
}

export interface JumpNode extends NodeBase {
  type: 'jump'
  /** a conversation address, or #<node uid> in the same file */
  target: string
  entry?: string
  args?: Record<string, ExprSrc>
  /** an entity to hand the target as its partner (default: the current partner) */
  partner?: ExprSrc
}

export interface EndNode extends NodeBase {
  type: 'end'
  result?: string
}

export type Node = LineNode | ChoiceNode | DoNode | SelectNode | CheckNode | CallNode | JumpNode | EndNode

export type SetOp = '=' | '+=' | '-=' | '*=' | '/='

/** One action; exactly one of set / cmd is present (checked by the validator). */
export interface Action {
  set?: string
  op?: SetOp
  to?: ExprSrc
  cmd?: string
  args?: Record<string, ExprSrc>
  wait?: boolean
  at?: 'end'
}

// ───────────────────────── locales/<locale>/**/*.strings.json ─────────────────────────

/** One conversation's translations into one locale (§11): line uid → translation. Path mirrors the conversation's. */
export interface StringsFile extends FileHeader {
  strings: Record<Uid, Translation>
}

export interface Translation {
  /** the translated text (same placeholders and plural / select forms as the source) */
  text: TextSrc
  /** sourceRev() of the source text it was translated from: when the source changes, the translation is stale */
  source_rev: string
  note?: string
}

// ───────────────────────── dialogue/**/*.layout.json ─────────────────────────

export interface LayoutFile extends FileHeader {
  /** node or scenario uid → canvas position */
  positions?: Record<Uid, Position>
  collapsed?: Uid[]
  backdrops?: Backdrop[]
  notes?: LayoutNote[]
  scenarios?: Scenario[]
}

export interface Position { x: number; y: number }

export interface Backdrop {
  /** b_ uid */
  uid: Uid
  title?: string
  x: number
  y: number
  w: number
  h: number
  /** a swatch name (SWATCHES in swatches.ts), never a CSS colour */
  color?: string
}

export interface LayoutNote {
  /** b_ uid */
  uid: Uid
  text: string
  x: number
  y: number
}

export interface Scenario {
  uid: Uid
  title?: string
  /** any node of the conversation; default its start entry */
  start?: Uid
  /** the entity id the conversation is with (for a conversation that declares a partner) */
  partner?: string
  /** role → entity id */
  roles?: Record<string, string>
  /** variable name (incl. entity.var) → value */
  variables?: Record<string, JsonScalar>
  /** call written as source, e.g. "has_item(ledger)" → value */
  functions?: Record<string, JsonScalar>
  /** memory keys marked seen once: a uid, or uid@<entity id> for a uid of a per_partner conversation */
  seen?: string[]
  seed?: number
  /** entities the game would register at run time (ids with ':'), registered before the scenario starts */
  entities?: ScenarioEntity[]
  note?: string
}

/** An entity a scenario registers before it starts, as a game would with register() (§10.10). */
export interface ScenarioEntity {
  /** a runtime id: identifiers joined by ':' (gen:vendor_1) */
  id: string
  type: string
  fields?: Record<string, JsonScalar>
  /** per-entity variable overrides (dialogue-owned) */
  variables?: Record<string, JsonScalar>
  /** not saved with the game (§10.10) */
  ephemeral?: boolean
}
