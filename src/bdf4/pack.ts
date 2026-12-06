/*
 * bdf4/pack.ts — the JSON pack a game loads (spec §10.3), and its files.
 *
 * A pack is what `buildPack` (build.ts) compiles a project into and what the
 * runtime runs from. It is plain JSON, written as files:
 *
 *   index.json                      PackIndex: the schema's runtime subset, the cast,
 *                                   address → conversation uid, the dispatch index
 *                                   (candidates pre-sorted), node/line uid → conversation uid
 *   chunks/<conversation uid>.json  PackChunk: one conversation, nodes as in the source
 *                                   minus text, notes and translator context
 *   strings/<locale>/<conv uid>.json  line uid → text, for each built locale
 *
 * Every object is built in a fixed order (author order for user-keyed maps,
 * sorted order for sets of uids and addresses), so the same project always
 * gives byte-identical files; writePack() is JSON.stringify with two-space
 * indent and a trailing newline. Keys are never numeric strings, so every
 * JSON reader (Godot's Dictionary included) keeps that order.
 *
 * Expressions and texts stay as source strings; the runtime parses each
 * once, lazily, and caches it (spec §16).
 */

import type {
  Action, CastTypeDecl, CheckModelDecl, CommandDecl, ConversationKind, EnumDecl, FunctionDecl, JsonScalar,
  Pick, Retry, TypeName, Uid, VariableDecl,
} from './types'

export const PACK_FORMAT = 'bdf-pack'
export const PACK_VERSION = 1

export interface PackSchema {
  enums: Record<string, EnumDecl>
  variables: Record<string, VariableDecl>
  functions: Record<string, FunctionDecl>
  commands: Record<string, CommandDecl>
  check_models: Record<string, CheckModelDecl>
  types: Record<string, CastTypeDecl>
}

export interface PackCastEntry {
  type: string
  player?: boolean
  fields?: Record<string, JsonScalar>
  variables?: Record<string, JsonScalar>
}

export interface PackDispatch {
  conversation: Uid
  /** cast id, cast type, or absent (any actor) */
  actor?: string
  specificity: 'cast' | 'type' | 'any'
  priority: number
  when?: string
  /** the conversation's declared partner type (the `when` sees partner as this type) */
  partner?: string
}

export interface PackIndex {
  format: string
  version: number
  name: string
  source_locale: string
  /** locales with a strings folder in this pack */
  locales: string[]
  schema: PackSchema
  cast: Record<string, PackCastEntry>
  /** conversation address → uid, sorted by address */
  conversations: Record<string, Uid>
  /** tag → candidates, best first (priority, then specificity, then address) */
  dispatch: Record<string, PackDispatch[]>
  /** every node and line uid → its conversation's uid, sorted by uid */
  uids: Record<Uid, Uid>
}

// ── compiled conversations: source nodes minus text, notes and context ──

interface PackNodeBase { uid: Uid; when?: string; do?: Action[]; tags?: string[] }

export interface PackVariant { uid: Uid; when?: string; direction?: string; tags?: string[] }
export interface PackOption {
  uid: Uid; when?: string; once?: boolean; if_unavailable?: 'hide' | 'lock'
  direction?: string; do?: Action[]; next?: Uid; tags?: string[]
}
export interface PackInclude { include: string; when?: string }
export interface PackCase { when?: string; weight?: number; next?: Uid }

export type PackNode =
  | PackNodeBase & { type: 'line'; speaker: string; pick?: Pick; variants: PackVariant[]; next?: Uid }
  | PackNodeBase & { type: 'choice'; options: (PackOption | PackInclude)[]; otherwise?: Uid }
  | PackNodeBase & { type: 'do'; next?: Uid }
  | PackNodeBase & { type: 'select'; pick?: Pick; cases: PackCase[] }
  | PackNodeBase & { type: 'check'; model: string; input: string; difficulty: string; retry?: Retry; outcomes?: Record<string, Uid> }
  | PackNodeBase & { type: 'call'; target: string; entry?: string; args?: Record<string, string>; partner?: string; next?: Uid }
  | PackNodeBase & { type: 'jump'; target: string; entry?: string; args?: Record<string, string>; partner?: string }
  | PackNodeBase & { type: 'end'; result?: string }

export interface PackChunk {
  uid: Uid
  address: string
  kind: ConversationKind
  /** the declared cast type of `partner` (§7), when the conversation declares one */
  partner?: string
  roles?: Record<string, TypeName>
  params?: Record<string, { type: TypeName; default?: JsonScalar }>
  entries: Record<string, Uid>
  nodes: PackNode[]
}

export interface Pack {
  index: PackIndex
  /** conversation uid → chunk */
  chunks: Record<Uid, PackChunk>
  /** locale → conversation uid → line uid → text */
  strings: Record<string, Record<Uid, Record<Uid, string>>>
}

/** What the runtime reads a pack through: the index up front, chunks and strings on demand. */
export interface PackSource {
  index: PackIndex
  /** the exact text of index.json (its SHA-256 is the save blob's `content`) */
  indexText: string
  chunk(uid: Uid): PackChunk | undefined
  strings(locale: string, conversation: Uid): Record<Uid, string> | undefined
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
    strings: (locale, uid) => parse<Record<Uid, string>>(`strings/${locale}/${uid}.json`),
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
