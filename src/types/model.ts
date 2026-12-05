/*
 * types/model.ts — the COMPOSED runtime model (design §2, the keystone).
 *
 * This mirrors the validator's `step_compose` model dict. The projectStore's
 * state IS this model. Objects are keyed by `(module, id)`, serialized as the
 * string "module:id" so they're usable as object keys and DOM ids.
 *
 * The single most important constraint (per the kickoff README): there is NO
 * card / entity / instance triple here. A node is a single DialogueEntry. A
 * library asset is a reference target, not graph topology.
 */

import type {
  TemplateFile, ManifestFile, BdfField, BdfCheck, EntryRole,
  VariableType, AssetFieldDef, AssetTypeDef,
} from '@/types/bdf'

/** "module:id" — composite identity, used as map key and DOM node id. */
export type Key = string

export function key(module: string, id: number): Key {
  return `${module}:${id}`
}
export function parseKey(k: Key): { module: string; id: number } {
  const i = k.lastIndexOf(':')
  return { module: k.slice(0, i), id: Number(k.slice(i + 1)) }
}

export type ModuleKind = 'template' | 'library' | 'content'

export type VarType = 'bool' | 'int' | 'float' | 'string' | 'enum'
export const VAR_TYPES: VarType[] = ['bool', 'int', 'float', 'string', 'enum']
export interface VariableRec {
  name: string
  scope: 'global' | 'conversation' | 'temp'
  type: VarType
  hint?: string
  members?: string[]        // enum options (when type === 'enum')
  default: unknown
  module: string
}

export interface ComputedRec {
  name: string
  type: 'bool' | 'number' | 'string' | 'enum'
  expression: string
  module: string
}

export interface ResolutionRec {
  name: string
  roll_fn?: string
  auto_success?: string
  auto_fail?: string
  label?: string
  description?: string
  module: string
}

export interface AssetRec {
  module: string
  id: number
  type: string
  external_id?: string
  is_pc: boolean
  fields: BdfField[]
}

export interface ConversationRec {
  module: string
  id: number
  title?: string
  root_entry_id: number
}

export interface EntryRec {
  module: string
  id: number
  conversation_id: number
  speaker_module?: string
  speaker_ref?: number
  role: EntryRole
  visibility: 'show' | 'hide' | 'locked'
  condition: string | null
  effect: string | null
  link_policy: 'first_true' | 'collect_valid'
  false_condition_action: 'Block' | 'Passthrough'
  is_root: boolean
  ends_conversation: boolean
  fields: BdfField[]
  check: BdfCheck | null
  /** Hub iteration prompts. [0] is the first-visit line (excluded from the
   *  cycle); [1..] are the return pool the engine picks from per menu_mode.
   *  Empty/absent → single prompt from the text field (default). */
  menu_variants?: string[]
  menu_mode?: 'clamp' | 'cycle' | 'random'
  canvas?: { x: number; y: number }
}

export interface LinkRec {
  id: number
  origin_module: string
  origin_conversation_id: number
  origin_entry_id: number
  destination_module: string
  destination_conversation_id: number
  destination_entry_id: number
  priority: 'High' | 'Normal' | 'Low'
  condition: string | null
  branch?: 'true' | 'false' | 'default'
  detached?: boolean
}

export interface ComposedModel {
  manifest: ManifestFile
  template: TemplateFile
  variables: Record<string, VariableRec>
  computed: Record<string, ComputedRec>
  resolution_models: Record<string, ResolutionRec>
  assets: Record<Key, AssetRec>
  conversations: Record<Key, ConversationRec>
  entries: Record<Key, EntryRec>
  links: LinkRec[]
  modules: Record<string, ModuleKind>

  /* provenance for decompose-on-save */
  modulePaths: Record<string, string>   // module_id -> file path
  templateModule: string
  libraryOrder: string[]                 // library module_ids in manifest order
  contentOrder: string[]                 // content module_ids in manifest order
}

/* ---- the five consolidated roles; archetypes ("node kinds") layer over them in lib/nodeKinds ---- */
export const ENTRY_ROLES = [
  'say', 'choice', 'hub', 'branch', 'silent',
] as const
export type Role = (typeof ENTRY_ROLES)[number]

export interface RoleMeta {
  role: Role
  label: string
  group: 'Content' | 'Flow'
  /** whether this role renders to the player at runtime (design §8 table) */
  renders: boolean
  swatch: string
  /** spotlight / palette description */
  hint: string
}

export const ROLE_META: Record<Role, RoleMeta> = {
  say:    { role: 'say',    label: 'Say',    group: 'Content', renders: true,  swatch: 'sky',    hint: 'Speaker utterance presented to the player' },
  choice: { role: 'choice', label: 'Choice', group: 'Content', renders: true,  swatch: 'amber',  hint: 'A selectable player option' },
  hub:    { role: 'hub',    label: 'Hub',    group: 'Content', renders: true,  swatch: 'violet', hint: 'Re-entry / looping menu point' },
  branch: { role: 'branch', label: 'Branch', group: 'Flow',    renders: false, swatch: 'rose',   hint: 'Silent N-way router: first matching case wins, with a default' },
  silent: { role: 'silent', label: 'Silent', group: 'Flow',    renders: false, swatch: 'sage',   hint: 'Apply effect (if any), then follow the link' },
}

/** Canonical text-field title. The editor labels it per role (Dialogue / Option
 *  label / Menu prompt); legacy titles are still recognized on read. */
export const TEXT_FIELD_TITLE = 'Text'
const TEXT_FIELD_TITLES = new Set(['Text', 'DialogueText', 'MenuText'])
export function findTextField<T extends { title: string }>(fields: T[] | undefined): T | undefined {
  return fields?.find(f => TEXT_FIELD_TITLES.has(f.title))
}

/* ---- ports (design §6) ---- */
export type PortSide = 'in' | 'out'
export interface PortSpec {
  /** stable id within a node, e.g. "in", "out", "success", "failure", "L9101" */
  id: string
  side: PortSide
  label?: string
  /** for ordered outputs (choice/hub), the link id this port emits */
  linkId?: number
  kind?: 'plain' | 'success' | 'failure' | 'true' | 'false' | 'ordered' | 'case' | 'default'
}

/* re-exports used widely so callers import from one place */
export type { VariableType, AssetFieldDef, AssetTypeDef, BdfField, BdfCheck, EntryRole }
