/*
 * bdf4/program.ts — a loaded pack, shared by every runtime that plays it.
 *
 * A Program reads the pack index once and each conversation chunk the first
 * time it is needed (memory follows what is in play, §10.3). Expressions and
 * texts in a pack are already compiled (compiled.ts), so loading a chunk is
 * only indexing its nodes: nothing is parsed or resolved here, and nothing
 * on the runtime side may import the parser, the name resolver or the type
 * checker (a test enforces the import graph). Programs hold no game or
 * dialogue state.
 */

import type { CText } from './compiled'
import type { PackCheckModel, PackChunk, PackFunction, PackIndex, PackNode, PackRule, PackSource } from './pack'
import { sha256 } from './sha256'
import { parseTypeName, T, type EntityView, type Declared, type Ty } from './ty'
import type { EntityTypeDecl, CommandDecl, EnumDecl, Uid, VariableDecl } from './types'
import { isUid } from './uid'

/** The pack's declarations, as the runtime reads them. */
export interface RuntimeSchema {
  enums: ReadonlyMap<string, Declared<EnumDecl>>
  variables: ReadonlyMap<string, Declared<VariableDecl>>
  functions: ReadonlyMap<string, Declared<PackFunction>>
  commands: ReadonlyMap<string, Declared<CommandDecl>>
  checkModels: ReadonlyMap<string, Declared<PackCheckModel>>
  types: ReadonlyMap<string, Declared<EntityTypeDecl>>
  rules: ReadonlyMap<string, Declared<PackRule>>
}

export interface LoadedChunk {
  chunk: PackChunk
  nodes: ReadonlyMap<Uid, PackNode>
  roleNames: ReadonlySet<string>
}

const declared = <T>(o: Record<string, T> | undefined): Map<string, Declared<T>> =>
  new Map(Object.entries(o ?? {}).map(([k, decl]) => [k, { decl, file: 'index.json', path: k }]))

export class Program {
  readonly source: PackSource
  readonly index: PackIndex
  readonly schema: RuntimeSchema
  readonly entities: EntityView
  private readonly chunks = new Map<Uid, LoadedChunk | null>()
  private hash: string | undefined
  private addresses: Map<Uid, string> | undefined

  constructor(source: PackSource) {
    this.source = source
    this.index = source.index
    const s = source.index.schema
    this.schema = {
      enums: declared(s.enums), variables: declared(s.variables), functions: declared(s.functions),
      commands: declared(s.commands), checkModels: declared(s.check_models), types: declared(s.types),
      rules: declared(source.index.rules),
    }
    const entries = declared(source.index.entities)
    const player = [...entries].find(([, e]) => e.decl.player)?.[0] ?? null
    this.entities = { entries, player }
  }

  /** SHA-256 of index.json: the save blob's `content`. */
  get contentHash(): string {
    return (this.hash ??= sha256(this.source.indexText))
  }

  /** A conversation uid from an address or a uid. */
  conversationUid(ref: string): Uid | undefined {
    if (isUid(ref, 'c')) return ref
    return this.index.conversations[ref]
  }

  /** A conversation's address from the index (no chunk is loaded). */
  addressOf(uid: Uid): string | undefined {
    this.addresses ??= new Map(Object.entries(this.index.conversations).map(([a, u]) => [u, a]))
    return this.addresses.get(uid)
  }

  conversation(uid: Uid): LoadedChunk | undefined {
    if (this.chunks.has(uid)) return this.chunks.get(uid) ?? undefined
    const chunk = this.source.chunk(uid)
    const loaded = chunk ? { chunk, nodes: new Map(chunk.nodes.map(n => [n.uid, n])), roleNames: new Set(Object.keys(chunk.roles ?? {})) } : null
    this.chunks.set(uid, loaded)
    return loaded ?? undefined
  }

  type(name: string): Ty {
    return parseTypeName(name, this.schema) ?? T.unknown
  }

  /** The compiled text of a line in a locale, falling back to the source locale. */
  lineText(conv: LoadedChunk, lineUid: Uid, locale: string): CText | undefined {
    return this.source.strings(locale, conv.chunk.uid)?.[lineUid] ?? this.source.strings(this.index.source_locale, conv.chunk.uid)?.[lineUid]
  }

  /**
   * Does a memory key (§10.4) fit the pack: `uid` for a uid of a global conversation, `uid@<entity id>`
   * for one of a per_partner conversation. 'unknown_uid' when the uid is not in the pack; 'bad_key'
   * for an unknown entity id or a key that does not fit the owning conversation's memory mode.
   */
  checkMemoryKey(key: string, entities: EntityView = this.entities): 'ok' | 'unknown_uid' | 'bad_key' {
    const at = key.indexOf('@')
    const uid = at < 0 ? key : key.slice(0, at)
    const home = Object.hasOwn(this.index.uids, uid) ? this.index.uids[uid] : undefined
    if (home === undefined) return 'unknown_uid'
    const perPartner = this.conversation(home)?.chunk.memory === 'per_partner'
    if (at < 0) return perPartner ? 'bad_key' : 'ok'
    return perPartner && entities.entries.has(key.slice(at + 1)) ? 'ok' : 'bad_key'
  }

  /** An enum member's declaration index (-1 if it is not a member). */
  enumIndex(enumName: string, member: string): number {
    return this.schema.enums.get(enumName)?.decl.members.indexOf(member) ?? -1
  }
}
