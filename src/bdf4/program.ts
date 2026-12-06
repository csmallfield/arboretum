/*
 * bdf4/program.ts — a loaded pack, shared by every runtime that plays it.
 *
 * A Program reads the pack index once and each conversation chunk the first
 * time it is needed (memory follows what is in play, §10.3). It rebuilds the
 * schema and cast views the step-1 library resolves names against
 * (scope.ts), so the runtime resolves names with exactly the rule the type
 * checker used, and it caches every compiled expression and text: an
 * expression is parsed and resolved once per conversation, however many
 * runtimes play it. Programs hold no game or dialogue state.
 */

import { compileExpr, type Compiled } from './eval'
import { partnerTypeFor } from './model'
import type { PackChunk, PackDispatch, PackIndex, PackNode, PackSource } from './pack'
import { compileText, type CompiledText } from './render'
import { parseTypeName, T, type CastView, type Declared, type SchemaView, type Scope, type Ty } from './scope'
import { sha256 } from './sha256'
import type { Uid } from './types'
import { isUid } from './uid'

export interface LoadedChunk {
  chunk: PackChunk
  nodes: ReadonlyMap<Uid, PackNode>
  /** the scope its expressions resolve in (roles, params, partner type, result) */
  scope: Scope
  roleNames: ReadonlySet<string>
  exprs: Map<string, Compiled>
  texts: Map<string, CompiledText>
}

const declared = <T>(o: Record<string, T> | undefined): Map<string, Declared<T>> =>
  new Map(Object.entries(o ?? {}).map(([k, decl]) => [k, { decl, file: 'index.json', path: k }]))

export class Program {
  readonly source: PackSource
  readonly index: PackIndex
  readonly schema: SchemaView
  readonly cast: CastView
  private readonly chunks = new Map<Uid, LoadedChunk | null>()
  private readonly globalExprs = new Map<string, Compiled>()
  private hash: string | undefined
  private addresses: Map<Uid, string> | undefined

  constructor(source: PackSource) {
    this.source = source
    this.index = source.index
    const s = source.index.schema
    this.schema = {
      enums: declared(s.enums), variables: declared(s.variables), functions: declared(s.functions),
      commands: declared(s.commands), checkModels: declared(s.check_models), types: declared(s.types),
    }
    const entries = declared(source.index.cast)
    const player = [...entries].find(([, e]) => e.decl.player)?.[0] ?? null
    this.cast = { entries, player }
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
    const loaded = chunk ? this.load(chunk) : null
    this.chunks.set(uid, loaded)
    return loaded ?? undefined
  }

  private load(chunk: PackChunk): LoadedChunk {
    const roles = new Map<string, string>()
    for (const [name, t] of Object.entries(chunk.roles ?? {})) {
      const ty = parseTypeName(t, this.schema)
      if (ty?.k === 'ref') roles.set(name, ty.castType)
    }
    const params = new Map<string, Ty>()
    for (const [name, p] of Object.entries(chunk.params ?? {})) params.set(name, this.type(p.type))
    const scope: Scope = { schema: this.schema, cast: this.cast, roles, params, partner: chunk.partner ?? null, result: true }
    return {
      chunk, nodes: new Map(chunk.nodes.map(n => [n.uid, n])), scope,
      roleNames: new Set(roles.keys()), exprs: new Map(), texts: new Map(),
    }
  }

  type(name: string): Ty {
    return parseTypeName(name, this.schema) ?? T.unknown
  }

  expr(conv: LoadedChunk, src: string): Compiled {
    let c = conv.exprs.get(src)
    if (!c) { c = compileExpr(src, conv.scope); conv.exprs.set(src, c) }
    return c
  }

  /** A text of a line in a locale (falling back to the source locale), compiled in its conversation's scope. */
  lineText(conv: LoadedChunk, lineUid: Uid, locale: string): CompiledText | undefined {
    const key = `${locale}\u0000${lineUid}`
    let t = conv.texts.get(key)
    if (t) return t
    const src = this.source.strings(locale, conv.chunk.uid)?.[lineUid] ?? this.source.strings(this.index.source_locale, conv.chunk.uid)?.[lineUid]
    if (src === undefined) return undefined
    t = compileText(src, conv.scope)
    conv.texts.set(key, t)
    return t
  }

  /** A dispatch `when`: no roles or params; partner typed by the candidate's actor. */
  dispatchExpr(c: PackDispatch): Compiled {
    return this.global(`dispatch\u0000${c.conversation}\u0000${c.when}`, c.when ?? 'true', {
      partner: partnerTypeFor(this, c.actor),
    })
  }

  /** A check model's condition, seeing roll (if the model rolls), input and difficulty. */
  modelExpr(model: string, src: string, rolls: boolean): Compiled {
    const locals = new Map<string, Ty>([['input', T.float], ['difficulty', T.float]])
    if (rolls) locals.set('roll', T.int)
    return this.global(`model\u0000${model}\u0000${src}`, src, { locals })
  }

  /** A constant expression (function mocks, scenario function keys): schema and cast only. */
  constExpr(src: string): Compiled {
    return this.global(`const\u0000${src}`, src, {})
  }

  private global(key: string, src: string, over: Partial<Scope>): Compiled {
    let c = this.globalExprs.get(key)
    if (!c) {
      c = compileExpr(src, { schema: this.schema, cast: this.cast, roles: new Map(), params: new Map(), partner: null, result: false, ...over })
      this.globalExprs.set(key, c)
    }
    return c
  }
}
