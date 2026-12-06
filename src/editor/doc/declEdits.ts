/*
 * editor/doc/declEdits.ts — editing operations on everything outside the
 * conversation graph: schema declarations, entities, rules, project.json,
 * and the files that hold them. Each is ONE doc.apply (one undo step).
 *
 * Plain edits replace a declaration's value in the file that declares it
 * (setDecl, setEntity, setRule — coalesced while typing); renames and
 * argument-list changes are the library's refactorings (bdf4
 * refactor-decl.ts), applied whole through `refactor`. Where a new
 * declaration goes is always explicit: the caller names the file (an
 * existing one, or one newFile() just created). No React here.
 */

import {
  FORMAT, VERSION, classifyPath, defaultLiteral, getAt, isDottedIdent, isIdent, setAt,
  type EntitiesFile, type EntityDecl, type JsonScalar, type ProjectFile, type RefactorResult, type RuleDecl, type SchemaFile, type VariableDecl,
} from '@/bdf4'
import type { EditResult } from './edits'
import type { FileChange, ProjectDoc } from './ProjectDoc'

export type DeclSection = 'enums' | 'variables' | 'functions' | 'commands' | 'check_models' | 'types' | 'tags'

/** The project's merged map for a schema section (the view the library keeps). */
export function declared(doc: ProjectDoc, section: DeclSection): ReadonlyMap<string, { decl: unknown; file: string; path: string }> {
  const key = section === 'check_models' ? 'checkModels' : section
  return doc.project.schema[key] as unknown as ReadonlyMap<string, { decl: unknown; file: string; path: string }>
}

/** Every file the doc holds, as parsed values (what refactorings read). */
export const filesOf = (doc: ProjectDoc): Record<string, unknown> => Object.fromEntries(doc.paths().map(p => [p, doc.value(p)]))

function applyChanges(doc: ProjectDoc, changes: Record<string, unknown | null>, label: string, coalesce?: string): boolean {
  const list: FileChange[] = Object.entries(changes).map(([path, value]) => ({ path, value }))
  return doc.apply(list, label, coalesce ? { coalesce } : {}) !== null
}

/** Apply a refactoring's result as one undo step. */
export function refactor(doc: ProjectDoc, r: RefactorResult, label: string): EditResult {
  if (!r.ok) return { ok: false, message: r.error, report: r.report }
  applyChanges(doc, r.changes, label)
  return { ok: true, report: r.report }
}

/** Replace (or, with undefined, remove) a member of a file at a path; an emptied section is dropped. */
function setMember(doc: ProjectDoc, file: string, path: string, value: unknown, label: string, coalesce?: string): EditResult {
  const v = doc.value(file)
  if (v === undefined) return { ok: false, message: `${file} is not readable` }
  let next = setAt(v, path, value)
  const section = path.slice(0, path.search(/[.[]/) < 0 ? path.length : path.search(/[.[]/))
  const s = getAt(next, section)
  if (value === undefined && s && typeof s === 'object' && !Array.isArray(s) && Object.keys(s).length === 0 && section !== 'entities' && section !== 'rules') next = setAt(next, section, undefined)
  applyChanges(doc, { [file]: next }, label, coalesce)
  return { ok: true }
}

const declPath = (section: DeclSection, name: string) => `${section}["${name}"]`

// ───────────────────────── schema declarations ─────────────────────────

/** Replace a declaration (where it is declared). */
export function setDecl(doc: ProjectDoc, section: DeclSection, name: string, decl: unknown, label = 'Edit declaration', coalesce?: string): EditResult {
  const d = declared(doc, section).get(name)
  if (!d) return { ok: false, message: `no ${section} "${name}"` }
  return setMember(doc, d.file, declPath(section, name), decl, label, coalesce)
}

/** Add a declaration to a named schema file. Refused when the name is taken in that section. */
export function addDecl(doc: ProjectDoc, file: string, section: DeclSection, name: string, decl: unknown): EditResult {
  if (classifyPath(file)?.kind !== 'schema') return { ok: false, message: `${file} is not a schema file` }
  const valid = section === 'variables' ? isDottedIdent(name) : isIdent(name)
  if (!valid) return { ok: false, message: `"${name}" is not a valid name` }
  if (declared(doc, section).has(name)) return { ok: false, message: `"${name}" is already declared` }
  if (section === 'functions' && doc.project.schema.rules.has(name)) return { ok: false, message: `"${name}" is already a rule` }
  return setMember(doc, file, declPath(section, name), decl, `Add ${name}`)
}

/** Remove a declaration (the caller shows its usages first). */
export function removeDecl(doc: ProjectDoc, section: DeclSection, name: string): EditResult {
  const d = declared(doc, section).get(name)
  if (!d) return { ok: false, message: `no ${section} "${name}"` }
  return setMember(doc, d.file, declPath(section, name), undefined, `Delete ${name}`)
}

/** A new variable's declaration: dialogue-owned with the type's default, or game-owned (read) with a mock. */
export function newVariable(doc: ProjectDoc, type: string, owner: 'dialogue' | 'game' = 'dialogue'): VariableDecl {
  const v = defaultLiteral(doc.project, type)
  return owner === 'game' ? { type, owner: 'game', mock: v } : { type, default: v }
}

/**
 * Bulk add: one variable per line of `text` (`name` or `name: type`), into `file`, in one undo step.
 * Returns what was added and what was skipped (and why).
 */
export function addVariables(doc: ProjectDoc, file: string, text: string, type = 'bool'): EditResult & { added: string[]; skipped: string[] } {
  const v = doc.value<SchemaFile>(file)
  if (!v || classifyPath(file)?.kind !== 'schema') return { ok: false, message: `${file} is not a schema file`, added: [], skipped: [] }
  const added: string[] = [], skipped: string[] = []
  const vars = { ...v.variables }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const m = /^([^\s:]+)\s*(?::\s*(\S+))?$/.exec(line)
    const name = m?.[1] ?? line
    const t = m?.[2] ?? type
    if (!m || !isDottedIdent(name)) { skipped.push(`${line}: not a variable name`); continue }
    if (doc.project.schema.variables.has(name) || vars[name]) { skipped.push(`${name}: already declared`); continue }
    if (!doc.project.schema.enums.has(t) && !['bool', 'int', 'float', 'string'].includes(t) && !(t.startsWith('ref:') && doc.project.schema.types.has(t.slice(4)))) { skipped.push(`${name}: unknown type ${t}`); continue }
    vars[name] = newVariable(doc, t)
    added.push(name)
  }
  if (added.length) applyChanges(doc, { [file]: { ...v, variables: vars } }, `Add ${added.length} variable${added.length === 1 ? '' : 's'}`)
  return { ok: added.length > 0, added, skipped, ...(added.length ? {} : { message: 'nothing to add' }) }
}

/** A variable's declaration under another owner: dialogue ↔ game, the members valid for each (default ↔ mock). */
export function withOwner(decl: VariableDecl, owner: 'dialogue' | 'game'): VariableDecl {
  const { owner: _o, access, scope, default: def, mock, ...rest } = decl
  if (owner === 'game') return { ...rest, owner: 'game', ...(access ? { access } : {}), ...(def !== undefined ? { mock: def } : mock !== undefined ? { mock } : {}) }
  return { ...rest, ...(scope ? { scope } : {}), ...(mock !== undefined ? { default: mock } : def !== undefined ? { default: def } : {}) }
}

/** A variable's declaration with another type: its default / mock reset to the new type's default literal. */
export function withType(doc: ProjectDoc, decl: VariableDecl, type: string): VariableDecl {
  const v = defaultLiteral(doc.project, type)
  const next: VariableDecl = { ...decl, type }
  if (decl.default !== undefined || (decl.owner ?? 'dialogue') === 'dialogue') next.default = v
  if (decl.owner === 'game') { delete next.default; next.mock = v }
  return next
}

// ───────────────────────── entities ─────────────────────────

const entityPath = (id: string) => `entities["${id}"]`

export function setEntity(doc: ProjectDoc, id: string, decl: EntityDecl, label = 'Edit entity', coalesce?: string): EditResult {
  const d = doc.project.entities.entries.get(id)
  if (!d) return { ok: false, message: `no entity "${id}"` }
  return setMember(doc, d.file, entityPath(id), decl, label, coalesce)
}

/** A new entity of a type in a named entities file: every field given (its type's default), no overrides. */
export function addEntity(doc: ProjectDoc, file: string, id: string, type: string): EditResult {
  if (classifyPath(file)?.kind !== 'entities') return { ok: false, message: `${file} is not an entities file` }
  if (!isIdent(id)) return { ok: false, message: `"${id}" is not a valid entity id` }
  if (doc.project.entities.entries.has(id)) return { ok: false, message: `"${id}" is already an entity` }
  const t = doc.project.schema.types.get(type)
  if (!t) return { ok: false, message: `no entity type "${type}"` }
  const fields: Record<string, JsonScalar> = {}
  for (const [f, ft] of Object.entries(t.decl.fields ?? {})) fields[f] = f === 'name' && ft === 'string' ? id : defaultLiteral(doc.project, ft)
  const decl: EntityDecl = { type, ...(Object.keys(fields).length ? { fields } : {}) }
  return setMember(doc, file, entityPath(id), decl, `Add entity ${id}`)
}

export function removeEntity(doc: ProjectDoc, id: string): EditResult {
  const d = doc.project.entities.entries.get(id)
  if (!d) return { ok: false, message: `no entity "${id}"` }
  if (d.decl.player) return { ok: false, message: `${id} is the player; flag another entity as the player first` }
  return setMember(doc, d.file, entityPath(id), undefined, `Delete entity ${id}`)
}

/** Make `id` the player: the flag moves from whoever held it (possibly in another file) — one undo step. */
export function setPlayer(doc: ProjectDoc, id: string): EditResult {
  const to = doc.project.entities.entries.get(id)
  if (!to) return { ok: false, message: `no entity "${id}"` }
  const changes: Record<string, unknown> = {}
  for (const [other, d] of doc.project.entities.entries) {
    if (!d.decl.player || other === id) continue
    const file = (changes[d.file] ?? doc.value(d.file)) as EntitiesFile
    const { player: _p, ...rest } = file.entities[other]
    changes[d.file] = setAt(file, entityPath(other), rest)
  }
  const file = (changes[to.file] ?? doc.value(to.file)) as EntitiesFile
  changes[to.file] = setAt(file, entityPath(id), { ...file.entities[id], player: true })
  applyChanges(doc, changes, `Make ${id} the player`)
  return { ok: true }
}

// ───────────────────────── rules ─────────────────────────

const rulePath = (name: string) => `rules["${name}"]`

export function setRule(doc: ProjectDoc, name: string, decl: RuleDecl, label = 'Edit rule', coalesce?: string): EditResult {
  const d = doc.project.schema.rules.get(name)
  if (!d) return { ok: false, message: `no rule "${name}"` }
  return setMember(doc, d.file, rulePath(name), decl, label, coalesce)
}

export function addRule(doc: ProjectDoc, file: string, name: string, decl: RuleDecl = { returns: 'bool', expr: 'true' }): EditResult {
  if (classifyPath(file)?.kind !== 'rules') return { ok: false, message: `${file} is not a rules file` }
  if (!isDottedIdent(name)) return { ok: false, message: `"${name}" is not a rule name` }
  if (doc.project.schema.rules.has(name) || doc.project.schema.functions.has(name)) return { ok: false, message: `"${name}" is already a rule or function` }
  return setMember(doc, file, rulePath(name), decl, `Add rule ${name}`)
}

export function removeRule(doc: ProjectDoc, name: string): EditResult {
  const d = doc.project.schema.rules.get(name)
  if (!d) return { ok: false, message: `no rule "${name}"` }
  return setMember(doc, d.file, rulePath(name), undefined, `Delete rule ${name}`)
}

// ───────────────────────── project.json ─────────────────────────

export function setProjectFile(doc: ProjectDoc, value: ProjectFile, label = 'Edit project settings', coalesce?: string): EditResult {
  applyChanges(doc, { 'project.json': value }, label, coalesce)
  return { ok: true }
}

// ───────────────────────── files ─────────────────────────

export type DeclFileKind = 'schema' | 'entities' | 'rules'

const FOLDER: Record<DeclFileKind, string> = { schema: 'schema/', entities: 'entities/', rules: 'rules/' }
const SUFFIX: Record<DeclFileKind, string> = { schema: '.schema.json', entities: '.entities.json', rules: '.rules.json' }

/** The path of a declarations file named `name` (folders allowed: `quests/main`). */
export const declFilePath = (kind: DeclFileKind, name: string) => `${FOLDER[kind]}${name}${SUFFIX[kind]}`
/** A declarations file's name as the author sees it: its path under its folder, without the suffix. */
export const declFileName = (kind: DeclFileKind, path: string) => path.slice(FOLDER[kind].length, -SUFFIX[kind].length)

const NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_-]*)*$/

function emptyFile(kind: DeclFileKind): unknown {
  return kind === 'entities' ? { format: FORMAT, version: VERSION, entities: {} } : kind === 'rules' ? { format: FORMAT, version: VERSION, rules: {} } : { format: FORMAT, version: VERSION }
}

/** Create an empty declarations file; returns its path. */
export function newFile(doc: ProjectDoc, kind: DeclFileKind, name: string): EditResult & { path?: string } {
  if (!NAME_RE.test(name)) return { ok: false, message: `"${name}" is not a file name (letters, digits, _ and -, folders joined by /)` }
  const path = declFilePath(kind, name)
  if (doc.has(path)) return { ok: false, message: `${path} already exists` }
  applyChanges(doc, { [path]: emptyFile(kind) }, `New file ${path}`)
  return { ok: true, path }
}

/** Rename (or move) a declarations file; its declarations keep their names. */
export function renameFile(doc: ProjectDoc, from: string, name: string): EditResult & { path?: string } {
  const kind = classifyPath(from)?.kind
  if (kind !== 'schema' && kind !== 'entities' && kind !== 'rules') return { ok: false, message: `${from} is not a declarations file` }
  if (!NAME_RE.test(name)) return { ok: false, message: `"${name}" is not a file name` }
  const to = declFilePath(kind, name)
  if (to === from) return { ok: true, path: to }
  if (doc.has(to)) return { ok: false, message: `${to} already exists` }
  applyChanges(doc, { [to]: doc.value(from), [from]: null }, `Rename ${from}`)
  return { ok: true, path: to }
}

/** How many declarations a file holds (shown before deleting it). */
export function declarationsIn(doc: ProjectDoc, path: string): number {
  const v = doc.value<Record<string, unknown>>(path)
  if (!v) return 0
  let n = 0
  for (const [k, section] of Object.entries(v)) if (k !== 'format' && k !== 'version' && section && typeof section === 'object') n += Object.keys(section).length
  return n
}

/** Delete a declarations file (the caller confirms with what it declares). */
export function deleteFile(doc: ProjectDoc, path: string): EditResult {
  if (!doc.has(path)) return { ok: false, message: `no file ${path}` }
  applyChanges(doc, { [path]: null }, `Delete ${path}`)
  return { ok: true }
}



// ───────────────────────── entity type members ─────────────────────────

/** Entities of a type, with their files (to keep their field values in step with the type). */
function entitiesOfType(doc: ProjectDoc, type: string): [string, string][] {
  return [...doc.project.entities.entries].filter(([, d]) => d.decl.type === type).map(([id, d]) => [id, d.file])
}

/**
 * Add a field to an entity type, and give every entity of the type its default value (every declared
 * field must be given on each entity) — one undo step across the schema and entities files.
 */
export function addField(doc: ProjectDoc, type: string, name: string, ftype: string): EditResult {
  const t = doc.project.schema.types.get(type)
  if (!t) return { ok: false, message: `no entity type "${type}"` }
  if (!isIdent(name)) return { ok: false, message: `"${name}" is not a valid field name` }
  if (t.decl.fields?.[name] !== undefined || t.decl.variables?.[name]) return { ok: false, message: `${type} already has "${name}"` }
  const changes: Record<string, unknown> = { [t.file]: setAt(doc.value(t.file), `${t.path}.fields.${name}`, ftype) }
  const v = defaultLiteral(doc.project, ftype)
  for (const [id, file] of entitiesOfType(doc, type)) changes[file] = setAt(changes[file] ?? doc.value(file), `entities["${id}"].fields.${name}`, v)
  applyChanges(doc, changes, `Add field ${type}.${name}`)
  return { ok: true }
}

/** Remove a field from an entity type and every entity's value for it — one undo step. */
export function removeField(doc: ProjectDoc, type: string, name: string): EditResult {
  const t = doc.project.schema.types.get(type)
  if (t?.decl.fields?.[name] === undefined) return { ok: false, message: `${type} has no field "${name}"` }
  const fields = { ...t.decl.fields }
  delete fields[name]
  const changes: Record<string, unknown> = { [t.file]: setAt(doc.value(t.file), `${t.path}.fields`, Object.keys(fields).length ? fields : undefined) }
  for (const [id, file] of entitiesOfType(doc, type)) {
    const cur = getAt(changes[file] ?? doc.value(file), `entities["${id}"].fields`) as Record<string, unknown> | undefined
    if (!cur || !Object.hasOwn(cur, name)) continue
    const { [name]: _drop, ...rest } = cur
    changes[file] = setAt(changes[file] ?? doc.value(file), `entities["${id}"].fields`, Object.keys(rest).length ? rest : undefined)
  }
  applyChanges(doc, changes, `Remove field ${type}.${name}`)
  return { ok: true }
}

/** Change a field's type; every entity's value for it is reset to the new type's default — one undo step. */
export function setFieldType(doc: ProjectDoc, type: string, name: string, ftype: string): EditResult {
  const t = doc.project.schema.types.get(type)
  if (t?.decl.fields?.[name] === undefined) return { ok: false, message: `${type} has no field "${name}"` }
  const changes: Record<string, unknown> = { [t.file]: setAt(doc.value(t.file), `${t.path}.fields.${name}`, ftype) }
  const v = defaultLiteral(doc.project, ftype)
  for (const [id, file] of entitiesOfType(doc, type)) changes[file] = setAt(changes[file] ?? doc.value(file), `entities["${id}"].fields.${name}`, v)
  applyChanges(doc, changes, `${type}.${name} is ${ftype}`)
  return { ok: true }
}

/** Remove a per-entity variable from a type and every entity's override of it — one undo step. */
export function removeEntityVariable(doc: ProjectDoc, type: string, name: string): EditResult {
  const t = doc.project.schema.types.get(type)
  if (!t?.decl.variables?.[name]) return { ok: false, message: `${type} has no variable "${name}"` }
  const vars = { ...t.decl.variables }
  delete vars[name]
  const changes: Record<string, unknown> = { [t.file]: setAt(doc.value(t.file), `${t.path}.variables`, Object.keys(vars).length ? vars : undefined) }
  for (const [id, file] of entitiesOfType(doc, type)) {
    const cur = getAt(changes[file] ?? doc.value(file), `entities["${id}"].variables`) as Record<string, unknown> | undefined
    if (!cur || !Object.hasOwn(cur, name)) continue
    const { [name]: _drop, ...rest } = cur
    changes[file] = setAt(changes[file] ?? doc.value(file), `entities["${id}"].variables`, Object.keys(rest).length ? rest : undefined)
  }
  applyChanges(doc, changes, `Remove ${type}.${name}`)
  return { ok: true }
}
