/*
 * types/bdf.ts — on-disk BDF module shapes.
 *
 * These mirror `bdf.schema.json` field-for-field. They are the *file* layer:
 * what compose() reads and decompose() writes. The runtime editor model lives
 * in types/model.ts and is produced by composing these.
 *
 * 0.3 deltas baked in here (design §10):
 *   - asset_types is an object map of AssetTypeDef (was a string[] in 0.2).
 *     compose() migrates the 0.2 array form on load.
 *   - an optional `x-editor` namespace on the manifest (backdrops, org,
 *     display prefs). Engine-ignored, stripped on export.
 */

export type FieldStorageType =
  | 'Text' | 'Number' | 'Boolean' | 'Reference' | 'Localized' | 'File'

export interface BdfField {
  title: string
  value: string
  type:  FieldStorageType
}

/* condition / effect / difficulty — bare string or { serialized } */
export type ExprString = string | { serialized: string }

/* ---- manifest ---- */
export interface ContentModuleRef {
  module_id: string
  path:      string
  load_mode?: 'eager' | 'lazy'
}

export interface ManifestExport {
  mode?: 'monolithic' | 'modular'
  out?:  string
  strip_template?: boolean
}

export interface ManifestFile {
  kind:    'manifest'
  format:  'bdf'
  version: string
  project?: string
  template: string
  libraries?: string[]
  content:  ContentModuleRef[]
  collision_policy?: 'error' | 'override_by_order'
  locales?: string[]
  export?:  ManifestExport
  /* 0.3 editor namespace — engine-ignored, stripped on export. */
  'x-editor'?: XEditor
}

/* ---- template ---- */
export interface VariableType {
  base: 'bool' | 'number' | 'string' | 'enum'
  min?: number
  max?: number
  ordered?: boolean
  members?: string[]
  label_bands?: { min: number; max: number; label: string }[]
}

export interface CheckPreset {
  resolution: string
  persistence?: 'retryable' | 'one_shot'
}

/* 0.3: per-asset-type field schema (design §10a) */
export interface AssetFieldDef {
  title: string
  type:  FieldStorageType
  label?: string
  widget?: 'line' | 'multiline' | 'select' | 'number' | 'toggle' | 'reference' | 'localized' | 'file'
  options?: string[]
  emptyLabel?: string
  hint?: string
  help?: string
  default?: string
  required?: boolean
  ref_types?: string[]
  of_type?: string
}

export interface AssetTypeDef {
  label?: string
  icon?:  string
  fields?: AssetFieldDef[]
}

export interface TemplateFile {
  kind:    'template'
  format:  'bdf'
  version?: string
  module:  string
  /** @deprecated named-type registry; variables now carry their own type */
  variable_types?: Record<string, VariableType>
  check_presets?: Record<string, CheckPreset>
  /* 0.3 object-map form. compose() migrates the 0.2 string[] form. */
  asset_types?: Record<string, AssetTypeDef>
  /* editor workflow opinion: node archetypes the palette/inspector render from.
     Absent → the editor's built-in "template 1" default set (see lib/nodeKinds). */
  node_kinds?: unknown[]
}

/* ---- library ---- */
export interface AssetEntry {
  id: number
  type: string
  external_id?: string
  /** marks the player-character asset — the default speaker for player choices */
  is_pc?: boolean
  fields?: BdfField[]
}

export interface VariableInstance {
  name: string
  type: 'bool' | 'int' | 'float' | 'string' | 'enum'
  scope?: 'global' | 'conversation' | 'temp'
  hint?: string
  members?: string[]
  default?: unknown
  /** @deprecated legacy named-type reference; read for migration only */
  of_type?: string
}

export interface ComputedVariable {
  name: string
  type: 'bool' | 'number' | 'string' | 'enum'
  expression: string
}

export interface ResolutionModel {
  name: string
  roll_fn?: string
  auto_success?: string
  auto_fail?: string
  label?: string
  /** Author-facing note: what this resolver is meant to do once it's wired up
   *  in the engine. Documentation only — no runtime meaning. */
  description?: string
}

export interface LibraryFile {
  kind:    'library'
  format:  'bdf'
  version?: string
  module:  string
  assets?: AssetEntry[]
  variables?: VariableInstance[]
  computed_variables?: ComputedVariable[]
  resolution_models?: ResolutionModel[]
}

/* ---- content ---- */
export interface BdfCheck {
  input: string
  resolution: string
  difficulty: string | number
  persistence: 'retryable' | 'one_shot'
  on_success?: number
  on_failure?: number
}

export interface BdfLink {
  id: number
  origin_conversation_id: number
  origin_entry_id: number
  destination_module?: string
  destination_conversation_id: number
  destination_entry_id: number
  priority?: 'High' | 'Normal' | 'Low'
  condition?: ExprString
  /** for links leaving a condition (true/false) or switch ('default') node.
   *  Engine-meaningful — the runtime routes accordingly. On a switch, the
   *  'default' link is the catch-all taken when no case condition matched. */
  branch?: 'true' | 'false' | 'default'
  /** a switch case whose wire was disconnected: keeps its condition but routes
   *  nowhere. Renders no edge; flagged in Problems until rewired or deleted. */
  detached?: boolean
}

export type EntryRole =
  | 'say' | 'choice' | 'hub' | 'branch' | 'silent'

export interface DialogueEntry {
  id: number
  conversation_id: number
  speaker_module?: string
  speaker_ref?: number
  role: EntryRole
  visibility?: 'show' | 'hide' | 'locked'
  fields?: BdfField[]
  condition?: ExprString
  effect?: ExprString
  check?: BdfCheck
  link_policy?: 'first_true' | 'collect_valid'
  false_condition_action?: 'Block' | 'Passthrough'
  is_root?: boolean
  /** explicit conversation terminal — engine-meaningful, lets the runtime
   *  cleanly close dialogue and lets the editor flag undecided endings */
  ends_conversation?: boolean
  /** Hub iteration prompts (engine contract): [0] first-visit line, excluded
   *  from the cycle; [1..] the return pool selected per menu_mode. */
  menu_variants?: string[]
  menu_mode?: 'clamp' | 'cycle' | 'random'
  canvas?: { x: number; y: number }
  outgoing_links?: BdfLink[]
}

export interface Conversation {
  id: number
  title?: string
  root_entry_id: number
  fields?: BdfField[]
  entries?: DialogueEntry[]
}

export interface ContentFile {
  kind:    'content'
  format:  'bdf'
  version?: string
  module:  string
  base_id?: number
  conversations?: Conversation[]
}

/* ---- the project as a set of files (transport + provenance) ---- */
export interface ProjectFiles {
  manifest: ManifestFile
  template: { path: string; doc: TemplateFile }
  libraries: { path: string; doc: LibraryFile }[]
  contents:  { module_id: string; path: string; doc: ContentFile }[]
}

/* ---- x-editor namespace (design §4) ---- */
export interface BackdropData {
  id: string
  title: string
  note: string
  color: string
  position: { x: number; y: number }
  size: { width: number; height: number }
}

export interface XEditor {
  /* schemaVersion of the x-editor blob itself */
  v?: number
  /* backdrops keyed by conversation key "module:convId" */
  backdrops?: Record<string, BackdropData[]>
  /* per-module monotonic id counters (entries/assets/links share a space here) */
  idCounters?: Record<string, number>
  /* editor-only per-entry metadata, keyed "module:id". Engine-irrelevant
     (the runtime just sees whatever links exist), so it lives here, not on the
     entry. Currently: multiInput — whether this node accepts >1 incoming link. */
  entryMeta?: Record<string, { multiInput?: boolean; kind?: string }>
  /* reserved: reconciled org tree blob (Phase 6) */
  org?: unknown
}
