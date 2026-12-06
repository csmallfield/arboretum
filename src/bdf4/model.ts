/*
 * bdf4/model.ts — the loaded Project and the scopes expressions are checked in.
 *
 * load.ts builds a Project; validate.ts and indexes.ts read it. The scope
 * builders live here because both the validator (type checks) and the index
 * (who uses which variable) must resolve names in exactly the same scope.
 *
 * `partner` (spec §6.2, §7) is the entity the conversation is with: the
 * engine supplies it at start, dispatch supplies the matched entity, and a
 * Call, Jump or include passes the caller's partner on (a Call or Jump may
 * hand over another entity instead). Its static type is the conversation's
 * own `"partner": "ref:<CastType>"` declaration and nothing else; without
 * one, `partner` is an unknown name there. (A Line's own `speaker` member is
 * unrelated: it names who says the line, and may be `partner`.)
 */

import type { Diagnostic } from './diagnostics'
import type { FileKind } from './files'
import type { ProjectIndex } from './indexes'
import type { JsonValue } from './json'
import { parseTypeName, type EntityView, type SchemaView, type Scope, type Ty } from './scope'
import type { ConversationFile, LayoutFile, Memory, Node, ProjectFile, RuleDecl, StringsFile } from './types'

export interface SourceFile {
  path: string
  kind: FileKind
  text: string
  /** the parsed JSON, before structure checks; absent on a syntax error */
  raw?: JsonValue
  /** given as a parsed value (an editor's object) rather than read as text: `text` is the canonical writer's */
  fromValue?: true
}

export interface LoadedConversation {
  /** path under dialogue/ without .conv.json, e.g. inn/marta_greeting */
  address: string
  /** project-relative file path */
  path: string
  file: ConversationFile
  layout?: LayoutFile
  layoutPath?: string
  /** uids of nodes/lines dropped for structural problems (not reported again as unknown) */
  droppedUids: ReadonlySet<string>
  /** false when the file had structural errors; flow analysis is then skipped */
  structurallyClean: boolean
}

export interface Project {
  files: ReadonlyMap<string, SourceFile>
  config: ProjectFile | null
  schema: SchemaView
  entities: EntityView
  /** sorted by address */
  conversations: LoadedConversation[]
  index: ProjectIndex
  /** problems found while loading (JSON, files, structure, duplicate declarations) */
  diagnostics: Diagnostic[]
  /** translations (locales/<locale>/<address>.strings.json), by conversation address, locales in path order */
  translations: Map<string, LocaleStrings[]>
}

/** One strings file: a conversation's translations into a locale. */
export interface LocaleStrings { locale: string; address: string; path: string; file: StringsFile }

// ───────────────────────── scopes ─────────────────────────

/** The entity type a dispatch entity names (an entity id or an entity type), or undefined. */
export function dispatchActorType(project: Pick<Project, 'schema' | 'entities'>, entity: string): string | undefined {
  const entry = project.entities.entries.get(entity)
  if (entry) return entry.decl.type
  return project.schema.types.has(entity) ? entity : undefined
}

/** The entity type a conversation declares for `partner`, or null when it declares none (or a broken type). */
export function partnerType(project: Pick<Project, 'schema'>, conv: Pick<ConversationFile, 'partner'>): string | null {
  if (conv.partner === undefined) return null
  const t = parseTypeName(conv.partner, project.schema)
  return t?.k === 'ref' ? t.entityType : null
}

/** The memory mode (§10.7) of the conversation that owns a node or line uid. */
export function memoryOf(project: Pick<Project, 'index'>, uid: string): Memory {
  const home = project.index.nodeByUid.get(uid) ?? project.index.lineByUid.get(uid)
  return home?.conversation.file.memory ?? 'global'
}

/** The conversation owning a node or line uid: its memory mode and declared partner type. */
export function uidOwner(project: Pick<Project, 'index' | 'schema'>, uid: string): { memory: Memory; partner: string | null } | undefined {
  const home = project.index.nodeByUid.get(uid) ?? project.index.lineByUid.get(uid)
  return home && { memory: home.conversation.file.memory ?? 'global', partner: partnerType(project, home.conversation.file) }
}

/** A memory key (§10.4): a uid, or uid@<entity id>. */
export function splitMemoryKey(key: string): { uid: string; entity?: string } {
  const at = key.indexOf('@')
  return at < 0 ? { uid: key } : { uid: key.slice(0, at), entity: key.slice(at + 1) }
}

/** Role name → entity type, for roles whose type is a valid ref:<CastType>. */
export function roleTypes(project: Pick<Project, 'schema'>, conv: ConversationFile): Map<string, string> {
  const out = new Map<string, string>()
  for (const [role, typeName] of Object.entries(conv.roles ?? {})) {
    const t = parseTypeName(typeName, project.schema)
    if (t?.k === 'ref') out.set(role, t.entityType)
  }
  return out
}

export function paramTypes(project: Pick<Project, 'schema'>, conv: ConversationFile): Map<string, Ty> {
  const out = new Map<string, Ty>()
  for (const [name, p] of Object.entries(conv.params ?? {})) out.set(name, parseTypeName(p.type, project.schema) ?? { k: 'unknown' })
  return out
}

/** Nodes a Call continues to: the only places `result` is readable. */
export function resultNodes(conv: ConversationFile): Set<string> {
  const out = new Set<string>()
  for (const n of conv.nodes) if (n.type === 'call' && n.next !== undefined) out.add(n.next)
  return out
}

export interface ConversationScopes {
  /** roles and params, no result */
  base: Scope
  /** the dispatch block's scope: no roles, params or result */
  dispatch: Scope
  /** the scope for expressions on or inside a node */
  node(node: Node): Scope
}

export function conversationScopes(project: Pick<Project, 'schema' | 'entities' | 'index'>, conv: ConversationFile): ConversationScopes {
  const hasUid = (uid: string) => project.index.nodeByUid.has(uid) || project.index.lineByUid.has(uid)
  const owner = (uid: string) => uidOwner(project, uid)
  const partner = partnerType(project, conv)
  const base: Scope = {
    schema: project.schema, entities: project.entities,
    roles: roleTypes(project, conv), params: paramTypes(project, conv),
    partner, result: false, hasUid, uidOwner: owner,
  }
  const withResult: Scope = { ...base, result: true }
  const results = resultNodes(conv)
  return {
    base,
    dispatch: { ...base, roles: new Map(), params: new Map() },
    node: n => (results.has(n.uid) ? withResult : base),
  }
}

/**
 * The scope a rule's expression is checked in (§9.3): schema variables, entities (pc included) and
 * the rule's own params — no partner, no roles, no result. seen()/count() see every uid, and a uid
 * of a per_partner conversation is refused there (memory.needs_partner: a rule has no partner).
 */
export function ruleScope(project: Pick<Project, 'schema' | 'entities' | 'index'>, rule: RuleDecl): Scope {
  const params = new Map<string, Ty>()
  for (const { name, type } of rule.params ?? []) params.set(name, parseTypeName(type, project.schema) ?? { k: 'unknown' })
  return {
    schema: project.schema, entities: project.entities, roles: new Map(), params, partner: null, result: false,
    hasUid: uid => project.index.nodeByUid.has(uid) || project.index.lineByUid.has(uid),
    uidOwner: uid => uidOwner(project, uid),
  }
}

/** A scope with only schema and entities: function mocks, defaults. */
export function globalScope(project: Pick<Project, 'schema' | 'entities'>, locals?: ReadonlyMap<string, Ty>): Scope {
  return { schema: project.schema, entities: project.entities, roles: new Map(), params: new Map(), partner: null, result: false, locals }
}
