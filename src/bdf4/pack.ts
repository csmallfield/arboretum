/*
 * bdf4/pack.ts — the JSON pack a game loads (spec §10.3), and its files.
 *
 * A pack is what `buildPack` (build.ts) compiles a project into and what the
 * runtime runs from. It is plain JSON, written as files:
 *
 *   index.json                      PackIndex: the schema's runtime subset, the authored
 *                                   entities, address → conversation uid, the dispatch index
 *                                   (candidates pre-sorted), node/line uid → conversation uid,
 *                                   the rules (expressions compiled)
 *   chunks/<conversation uid>.json  PackChunk: one conversation, its nodes with every
 *                                   expression compiled, minus text, notes and context
 *   strings/<locale>/<conv uid>.json  line uid → compiled text, for each built locale
 *
 * Order never comes from a JSON object's key order (spec §10.3): anything
 * whose order is meaning is an array in that order — the args of functions
 * and commands and the params of rules (lists of { name, type }), a command
 * action's arguments in its command's declaration order and a Call's or
 * Jump's arguments in ascending name order (lists of { name, value }), the
 * dispatch candidates, nodes, variants, options and cases. Every user-keyed
 * map is written with its keys in ascending code-point order and is only ever
 * looked up, never iterated for an order; objects of a fixed shape are built
 * member by member in a fixed order. So the same project — whatever the key
 * order of its source files — gives byte-identical files; writePack() is
 * JSON.stringify with two-space indent and a trailing newline.
 *
 * Every expression and text is compiled (compiled.ts, spec §10.3.1): names
 * resolved, operators typed. A runtime evaluates that form only; with
 * buildPack(project, { debug: true }) each root also keeps its source as
 * `src`, which runtimes ignore.
 */

import type { CEntity, CRoot, CTarget, CText, Memory } from './compiled'
import type { NamedType } from './ty'
import type {
  EntityTypeDecl, ConversationKind, EnumDecl, InterruptPolicy, JsonScalar, Pick, Retry, TypeName, Uid, VariableDecl,
} from './types'

export const PACK_FORMAT = 'bdf-pack'
export const PACK_VERSION = 4

/** A declared function: its args in declaration order (calls are positional), its mock (a constant expression) compiled. */
export interface PackFunction {
  args?: NamedType[]
  returns: TypeName
  mock?: CRoot
}

/** A command: its args in declaration order (the order they are evaluated, delivered and printed in). */
export interface PackCommand {
  args?: NamedType[]
  blocking?: boolean
}

/** A check model: its conditions compiled (they see the locals roll, input, difficulty). */
export interface PackCheckModel {
  roll?: string
  compare: CRoot
  outcomes: string[]
  pass?: string
  fail?: string
  auto?: Record<string, CRoot>
}

/** A rule (§9.3): its expression compiled in the rule scope (its params, no partner, no roles). */
export interface PackRule {
  /** in declaration order: calls bind positionally */
  params?: NamedType[]
  returns: TypeName
  expr: CRoot
}

export interface PackSchema {
  enums: Record<string, EnumDecl>
  variables: Record<string, VariableDecl>
  functions: Record<string, PackFunction>
  commands: Record<string, PackCommand>
  check_models: Record<string, PackCheckModel>
  types: Record<string, EntityTypeDecl>
}

export interface PackEntity {
  type: string
  player?: boolean
  fields?: Record<string, JsonScalar>
  variables?: Record<string, JsonScalar>
}

export interface PackDispatch {
  conversation: Uid
  /** entity id, entity type, or absent (any entity) */
  entity?: string
  specificity: 'entity' | 'type' | 'any'
  priority: number
  /** compiled; partner is the queried entity */
  when?: CRoot
}

export interface PackIndex {
  format: string
  version: number
  name: string
  source_locale: string
  /** locales with a strings folder in this pack */
  locales: string[]
  schema: PackSchema
  entities: Record<string, PackEntity>
  /** conversation address → uid, sorted by address */
  conversations: Record<string, Uid>
  /** tag → candidates, best first (priority, then specificity, then address) */
  dispatch: Record<string, PackDispatch[]>
  /** every node and line uid → its conversation's uid, sorted by uid */
  uids: Record<Uid, Uid>
  /** rules, by name */
  rules: Record<string, PackRule>
}

// ── compiled conversations: source nodes with expressions compiled, minus text, notes and context ──

/**
 * An action: an assignment (compound operators already spelled out, so always `=`), or a
 * command. `wait` is present (true) exactly when the command blocks: blocking in the schema and
 * not `wait: false`. A deferred (`at: "end"`) blocking command is awaited when the dialogue
 * reaches its End, never when it is abandoned.
 */
export type PackAction =
  | { set: CTarget; to: CRoot }
  /** args in the command's declaration order */
  | { cmd: string; args?: PackArg[]; wait?: true; at?: 'end' }

/** A bound argument: a command action's (declaration order) or a Call's or Jump's (ascending by name, the order they are evaluated in). */
export interface PackArg { name: string; value: CRoot }

interface PackNodeBase { uid: Uid; when?: CRoot; do?: PackAction[]; tags?: string[] }

export interface PackVariant { uid: Uid; when?: CRoot; direction?: string; tags?: string[] }
export interface PackOption {
  uid: Uid; when?: CRoot; once?: boolean; if_unavailable?: 'hide' | 'lock'
  direction?: string; do?: PackAction[]; next?: Uid; tags?: string[]
}
export interface PackInclude { include: string; when?: CRoot }
export interface PackCase { when?: CRoot; weight?: number; next?: Uid }

export type PackNode =
  | PackNodeBase & { type: 'line'; speaker: CEntity; pick?: Pick; variants: PackVariant[]; next?: Uid }
  | PackNodeBase & { type: 'choice'; options: (PackOption | PackInclude)[]; otherwise?: Uid }
  | PackNodeBase & { type: 'do'; next?: Uid }
  | PackNodeBase & { type: 'select'; pick?: Pick; cases: PackCase[] }
  | PackNodeBase & { type: 'check'; model: string; input: CRoot; difficulty: CRoot; retry?: Retry; outcomes?: Record<string, Uid> }
  | PackNodeBase & { type: 'call'; target: string; entry?: string; args?: PackArg[]; partner?: CRoot; next?: Uid }
  | PackNodeBase & { type: 'jump'; target: string; entry?: string; args?: PackArg[]; partner?: CRoot }
  | PackNodeBase & { type: 'end'; result?: string }

export interface PackChunk {
  uid: Uid
  address: string
  kind: ConversationKind
  /** the declared entity type of `partner` (§7), when the conversation declares one */
  partner?: string
  /** present (per_partner) only when not global */
  memory?: Exclude<Memory, 'global'>
  /** present only when not abandon (§10.11) */
  interrupt?: Exclude<InterruptPolicy, 'abandon'>
  /** the entry played as a call when the dialogue resumes */
  on_resume?: string
  roles?: Record<string, TypeName>
  params?: Record<string, { type: TypeName; default?: JsonScalar }>
  entries: Record<string, Uid>
  nodes: PackNode[]
}

export interface Pack {
  index: PackIndex
  /** conversation uid → chunk */
  chunks: Record<Uid, PackChunk>
  /** locale → conversation uid → line uid → compiled text */
  strings: Record<string, Record<Uid, Record<Uid, CText>>>
}

/** What the runtime reads a pack through: the index up front, chunks and strings on demand. */
export interface PackSource {
  index: PackIndex
  /** the exact text of index.json (its SHA-256 is the save blob's `content`) */
  indexText: string
  chunk(uid: Uid): PackChunk | undefined
  strings(locale: string, conversation: Uid): Record<Uid, CText> | undefined
}

export function packJson(value: unknown): string {
  return JSON.stringify(value, null, 2) + '\n'
}

/** The pack as files: path → text. */
export function writePack(pack: Pack): Record<string, string> {
  const out: Record<string, string> = { 'index.json': packJson(pack.index) }
  for (const [uid, chunk] of Object.entries(pack.chunks)) out[`chunks/${uid}.json`] = packJson(chunk)
  for (const [locale, convs] of Object.entries(pack.strings)) {
    for (const [uid, table] of Object.entries(convs)) out[`strings/${locale}/${uid}.json`] = packJson(table)
  }
  return out
}

/** A PackSource over pack files (as writePack produced them), parsing each file on first use. */
export function filesSource(files: Readonly<Record<string, string>>): PackSource | { error: string } {
  const indexText = files['index.json']
  if (indexText === undefined) return { error: 'the pack has no index.json' }
  let index: PackIndex
  try { index = JSON.parse(indexText) as PackIndex } catch (e) { return { error: `index.json: ${(e as Error).message}` } }
  if (index.format !== PACK_FORMAT || index.version !== PACK_VERSION) return { error: `index.json is not a ${PACK_FORMAT} version ${PACK_VERSION}` }
  const parse = <T>(path: string): T | undefined => {
    const text = files[path]
    if (text === undefined) return undefined
    try { return JSON.parse(text) as T } catch { return undefined }
  }
  return {
    index,
    indexText,
    chunk: uid => parse<PackChunk>(`chunks/${uid}.json`),
    strings: (locale, uid) => parse<Record<Uid, CText>>(`strings/${locale}/${uid}.json`),
  }
}

/** A PackSource over an in-memory pack (Playtest, tests). */
export function memorySource(pack: Pack): PackSource {
  return {
    index: pack.index,
    indexText: packJson(pack.index),
    chunk: uid => pack.chunks[uid],
    strings: (locale, uid) => pack.strings[locale]?.[uid],
  }
}
