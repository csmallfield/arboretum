/*
 * bdf4/refactor-decl.ts — refactorings of declarations: everything outside
 * the conversation graph (schema, entities, rules), as pure functions over
 * the files.
 *
 * Like refactor.ts, each takes the loaded Project (names are resolved in it,
 * as it is before the change) and the files as parsed values, and returns
 * the files it changes plus a report. The declaration changes in its file;
 * every use is rewritten through walk.ts — by span inside expressions and
 * texts, by key in maps, by value in literals — so applying the result
 * leaves a project that validates exactly as before, apart from what the
 * report lists (an added argument filled with a placeholder, a removed
 * outcome's wire dropped).
 *
 *   renameVariable            a global variable
 *   renameEntityVariable      a per-entity variable of a type (piper.rep)
 *   renameField               an entity type's field
 *   renameEnum, renameEnumMember, reorderEnumMembers
 *   renameFunction, setFunctionArgs     call sites follow (positional)
 *   renameCommand, setCommandArgs       cmd actions follow (by name)
 *   renameRule, setRuleParams           callers and the rule's own expression
 *   renameCheckModel, setOutcomes       Check nodes' models and outcome keys
 *   renameTag, renameTagNamespace
 *   renameEntityType          every ref:<Type>, entity types, dispatch
 *   renameEntity              expressions, speakers, literals, dispatch, scenarios
 *   findUsages(target)        every place a declaration is named (the same walk)
 *
 * An argument list change is given as the new list plus, for each new
 * argument, the index of the old argument it continues (null: a new one);
 * a rename keeps the index, a reorder permutes, a removal drops it. Call
 * sites are rewritten mechanically — reordered, dropped — and a new argument
 * is filled with its type's placeholder literal, reported so the author can
 * put the real value in.
 */

import { classifyPath } from './files'
import type { Project } from './model'
import { isDottedIdent, isIdent } from './names'
import { literalFor } from './nodekit'
import { renameKey, setAt } from './paths'
import type { RefactorResult } from './refactor'
import { globalScope } from './model'
import { resolveName, type Resolution } from './scope'
import type { ArgDecl, CheckModelDecl, EntitiesFile, JsonScalar, SchemaFile } from './types'
import { walkProject, type Files, type Hooks, type Place, type WalkOptions } from './walk'

type SchemaSection = 'enums' | 'variables' | 'functions' | 'commands' | 'check_models' | 'types' | 'tags'

const fail = (error: string, report?: string[]): RefactorResult => ({ ok: false, error, ...(report ? { report } : {}) })
const RESERVED = new Set(['pc', 'partner', 'result', 'seen', 'count', 'random', 'and', 'or', 'not', 'true', 'false'])

/** Collected changes: the walk's, then declaration edits on top (reads see earlier writes). */
class Changes {
  readonly changes: Record<string, unknown | null> = {}
  readonly report: string[] = []
  private readonly files: Files
  constructor(files: Files) { this.files = files }
  get<T>(path: string): T { return (Object.hasOwn(this.changes, path) ? this.changes[path] : this.files[path]) as T }
  set(path: string, value: unknown): void { this.changes[path] = value }
  merge(c: Record<string, unknown>): number { Object.assign(this.changes, c); return Object.keys(c).length }
  /** report how many files the walk rewrote */
  rewrote(n: number, what: string): void { if (n) this.report.push(`rewrote ${what} in ${n} file${n === 1 ? '' : 's'}`) }
  done(): RefactorResult { return { ok: true, changes: this.changes, report: this.report } }
}

/** The file a schema declaration lives in, or undefined. */
function declFile(project: Project, section: SchemaSection, name: string): string | undefined {
  const key = section === 'check_models' ? 'checkModels' : section
  return (project.schema[key] as unknown as ReadonlyMap<string, { file: string }>).get(name)?.file
}

/** Does `name` already mean something as a head in expressions (entity id, enum, type)? */
function taken(project: Project, name: string): boolean {
  return project.entities.entries.has(name) || project.schema.enums.has(name) || project.schema.types.has(name) || RESERVED.has(name)
}

const paths = (files: Files, kind: string) => Object.keys(files).filter(p => classifyPath(p)?.kind === kind)

/** Conversations the index lists under any of `keys` in a uses map (whoever names it). */
function usersOf(project: Project, map: keyof Project['index']['uses'], keys: readonly string[]): WalkOptions {
  const set = new Set<string>()
  for (const k of keys) for (const r of project.index.uses[map].get(k) ?? []) if (r.conversation) set.add(r.conversation)
  return { only: a => set.has(a) }
}

// ───────────────────────── variables, fields ─────────────────────────

export function renameVariable(project: Project, files: Files, from: string, to: string): RefactorResult {
  const file = declFile(project, 'variables', from)
  if (!file) return fail(`no variable "${from}"`)
  if (from === to) return fail('the name is unchanged')
  if (!isDottedIdent(to)) return fail(`"${to}" is not a variable name (identifiers joined by dots)`)
  if (project.schema.variables.has(to)) return fail(`"${to}" is already a variable`)
  const head = to.split('.')[0]
  if (taken(project, head)) return fail(`"${head}" already means something else in expressions`)
  const c = new Changes(files)
  const n = c.merge(walkProject(project, files, {
    name: (_name, r) => (r.k === 'variable' && r.name === from ? to : undefined),
  }, usersOf(project, 'variables', [from])))
  c.set(file, renameKey(c.get(file), 'variables', from, to))
  c.rewrote(n, `uses of ${from}`)
  return c.done()
}

/** Rename a per-entity variable of an entity type: `piper.rep` → `piper.standing` for every entity of the type. */
export function renameEntityVariable(project: Project, files: Files, type: string, from: string, to: string): RefactorResult {
  const t = project.schema.types.get(type)
  if (!t?.decl.variables?.[from]) return fail(`${type} has no variable "${from}"`)
  if (!isIdent(to)) return fail(`"${to}" is not a valid name`)
  if (t.decl.variables[to] || t.decl.fields?.[to] !== undefined) return fail(`${type} already has a variable or field "${to}"`)
  return renameMember(project, files, type, 'variables', from, to)
}

/** Rename a field of an entity type: every `<entity>.field`, every entity's field value key. */
export function renameField(project: Project, files: Files, type: string, from: string, to: string): RefactorResult {
  const t = project.schema.types.get(type)
  if (t?.decl.fields?.[from] === undefined) return fail(`${type} has no field "${from}"`)
  if (!isIdent(to)) return fail(`"${to}" is not a valid name`)
  if (t.decl.fields[to] !== undefined || t.decl.variables?.[to]) return fail(`${type} already has a variable or field "${to}"`)
  return renameMember(project, files, type, 'fields', from, to)
}

function renameMember(project: Project, files: Files, type: string, member: 'variables' | 'fields', from: string, to: string): RefactorResult {
  const decl = project.schema.types.get(type)!
  const c = new Changes(files)
  const matches = (r: Resolution) => member === 'variables'
    ? r.k === 'entity_variable' && r.entityType === type && r.variable === from
    : r.k === 'entity_field' && r.entityType === type && r.field === from
  const n = c.merge(walkProject(project, files, {
    name: (name, r) => (matches(r) ? `${name.slice(0, name.lastIndexOf('.'))}.${to}` : undefined),
    entityMembers: (t, m, values) => (t === type && m === member && Object.hasOwn(values, from) ? renameMap(values, from, to) : undefined),
  }, usersOf(project, member === 'variables' ? 'entityVariables' : 'entityFields', [`${type}.${from}`])))
  c.set(decl.file, renameKey(c.get(decl.file), `types["${type}"].${member}`, from, to))
  c.rewrote(n, `uses of ${type}.${from}`)
  return c.done()
}

function renameMap<V>(m: Readonly<Record<string, V>>, from: string, to: string): Record<string, V> {
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [k === from ? to : k, v]))
}

// ───────────────────────── enums ─────────────────────────

export function renameEnum(project: Project, files: Files, from: string, to: string): RefactorResult {
  const file = declFile(project, 'enums', from)
  if (!file) return fail(`no enum "${from}"`)
  if (!isIdent(to)) return fail(`"${to}" is not a valid name`)
  if (taken(project, to) || project.schema.variables.has(to)) return fail(`"${to}" already means something else`)
  const c = new Changes(files)
  const n = c.merge(walkProject(project, files, {
    name: (_name, r) => (r.k === 'enum_member' && r.enumName === from ? `${to}.${r.member}` : undefined),
    typeName: t => (t === from ? to : undefined),
  }))
  c.set(file, renameKey(c.get(file), 'enums', from, to))
  c.rewrote(n, `uses of ${from}`)
  return c.done()
}

/** Rename an enum member: `Enum.member` in expressions, select keys over the enum, stored defaults, overrides and scenario values. */
export function renameEnumMember(project: Project, files: Files, enumName: string, from: string, to: string): RefactorResult {
  const d = project.schema.enums.get(enumName)
  if (!d) return fail(`no enum "${enumName}"`)
  if (!d.decl.members.includes(from)) return fail(`${enumName} has no member "${from}"`)
  if (!isIdent(to)) return fail(`"${to}" is not a valid member name`)
  if (d.decl.members.includes(to)) return fail(`${enumName} already has a member "${to}"`)
  const c = new Changes(files)
  const n = c.merge(walkProject(project, files, {
    name: (_name, r) => (r.k === 'enum_member' && r.enumName === enumName && r.member === from ? `${enumName}.${to}` : undefined),
    selectKey: (e, key) => (e === enumName && key === from ? to : undefined),
    literal: (type, value) => (type === enumName && value === from ? to : undefined),
  }))
  const file = c.get<SchemaFile>(d.file)
  c.set(d.file, setAt(file, `enums["${enumName}"].members`, d.decl.members.map(m => (m === from ? to : m))))
  c.rewrote(n, `uses of ${enumName}.${from}`)
  return c.done()
}

/** Reorder an enum's members. Nothing else changes; for an ordered enum the report says comparisons now mean something else. */
export function reorderEnumMembers(project: Project, files: Files, enumName: string, members: readonly string[]): RefactorResult {
  const d = project.schema.enums.get(enumName)
  if (!d) return fail(`no enum "${enumName}"`)
  if ([...members].sort().join() !== [...d.decl.members].sort().join()) return fail('a reorder must keep the same members')
  const c = new Changes(files)
  c.set(d.file, setAt(c.get(d.file), `enums["${enumName}"].members`, [...members]))
  if (d.decl.ordered) {
    const uses = [...project.index.uses.enumMembers].filter(([k]) => k.startsWith(`${enumName}.`)).reduce((n, [, l]) => n + l.length, 0)
    c.report.push(`${enumName} is ordered: < and > now compare by the new order (${uses} use${uses === 1 ? '' : 's'} of its members)`)
  }
  return c.done()
}

// ───────────────────────── functions, rules, commands ─────────────────────────

export function renameFunction(project: Project, files: Files, from: string, to: string): RefactorResult {
  const file = declFile(project, 'functions', from)
  if (!file) return fail(`no function "${from}"`)
  if (!isIdent(to)) return fail(`"${to}" is not a valid function name`)
  if (project.schema.functions.has(to) || project.schema.rules.has(to) || RESERVED.has(to)) return fail(`"${to}" is already a function, rule or builtin`)
  const c = new Changes(files)
  const n = c.merge(walkProject(project, files, { call: call => (call.callee === from ? { callee: to } : undefined) }, usersOf(project, 'functions', [from])))
  c.set(file, renameKey(c.get(file), 'functions', from, to))
  c.rewrote(n, `calls of ${from}`)
  return c.done()
}

export function renameRule(project: Project, files: Files, from: string, to: string): RefactorResult {
  const d = project.schema.rules.get(from)
  if (!d) return fail(`no rule "${from}"`)
  if (!isDottedIdent(to)) return fail(`"${to}" is not a rule name (identifiers joined by dots)`)
  if (project.schema.functions.has(to) || project.schema.rules.has(to) || RESERVED.has(to)) return fail(`"${to}" is already a function, rule or builtin`)
  const c = new Changes(files)
  const n = c.merge(walkProject(project, files, { call: call => (call.callee === from ? { callee: to } : undefined) }, usersOf(project, 'rules', [from])))
  c.set(d.file, renameKey(c.get(d.file), 'rules', from, to))
  c.rewrote(n, `calls of ${from}`)
  return c.done()
}

/** For each new argument, the index of the old one it continues (null: new). */
export type ArgMapping = readonly (number | null)[]

function checkArgs(args: readonly ArgDecl[], mapping: ArgMapping, old: readonly ArgDecl[]): string | null {
  if (args.length !== mapping.length) return 'one mapping entry per argument'
  const names = new Set<string>()
  for (const a of args) {
    if (!isIdent(a.name)) return `"${a.name}" is not a valid argument name`
    if (names.has(a.name)) return `argument "${a.name}" is given twice`
    names.add(a.name)
  }
  const used = mapping.filter((m): m is number => m !== null)
  if (new Set(used).size !== used.length || used.some(m => m < 0 || m >= old.length)) return 'each old argument continues at most once'
  return null
}

/** Rebuild a positional call's arguments for a new list; placeholders for new ones. */
function positional(project: Project, args: readonly ArgDecl[], mapping: ArgMapping, removed: string[], added: string[], at: Place, callee: string) {
  return (old: readonly string[]): string[] => {
    const out = mapping.map((m, i) => (m === null ? literalFor(args[i].type, project) : old[m] ?? literalFor(args[i].type, project)))
    const where = `${at.conversation ?? at.rule ?? at.file} ${at.path}`
    old.forEach((src, j) => { if (!mapping.includes(j)) removed.push(`${where}: dropped argument ${src} of ${callee}()`) })
    mapping.forEach((m, i) => { if (m === null) added.push(`${where}: ${callee}() takes ${args[i].name}; put the value in (now ${out[i]})`) })
    return out
  }
}

function setPositionalArgs(project: Project, files: Files, kind: 'function' | 'rule', name: string, args: readonly ArgDecl[], mapping: ArgMapping): RefactorResult {
  const d = kind === 'function' ? project.schema.functions.get(name) : project.schema.rules.get(name)
  if (!d) return fail(`no ${kind} "${name}"`)
  const old = kind === 'function' ? (d.decl as { args?: ArgDecl[] }).args ?? [] : (d.decl as { params?: ArgDecl[] }).params ?? []
  const problem = checkArgs(args, mapping, old)
  if (problem) return fail(problem)
  const c = new Changes(files)
  const removed: string[] = [], added: string[] = []
  const reordered = mapping.some((m, i) => m !== i) || old.length !== args.length
  const renamedParams = new Map<string, string>()
  if (kind === 'rule') mapping.forEach((m, i) => { if (m !== null && old[m].name !== args[i].name) renamedParams.set(old[m].name, args[i].name) })
  const hooks: Hooks = {
    call: (call, at) => (call.callee === name && reordered ? { args: positional(project, args, mapping, removed, added, at, name)(call.args) } : undefined),
    name: (n, r, _scope, at) => {
      if (kind !== 'rule' || at.rule !== name) return undefined
      const head = n.split('.')[0]
      const isParam = r.k === 'param' || ((r.k === 'entity' || r.k === 'entity_variable' || r.k === 'entity_field') && r.entity === head)
      return isParam && renamedParams.has(head) ? renamedParams.get(head)! + n.slice(head.length) : undefined
    },
  }
  const n = c.merge(walkProject(project, files, hooks, kind === 'function' ? usersOf(project, 'functions', [name]) : usersOf(project, 'rules', [name])))
  const member = kind === 'function' ? `functions["${name}"].args` : `rules["${name}"].params`
  c.set(d.file, setAt(c.get(d.file), member, args.length ? args.map(a => ({ ...a })) : undefined))
  c.rewrote(n, `calls of ${name}`)
  c.report.push(...removed, ...added)
  return c.done()
}

/** A function's new argument list: call sites are reordered, dropped arguments removed, new ones get a placeholder. */
export function setFunctionArgs(project: Project, files: Files, name: string, args: readonly ArgDecl[], mapping: ArgMapping): RefactorResult {
  return setPositionalArgs(project, files, 'function', name, args, mapping)
}

/** A rule's new params: callers as for a function; renamed params are renamed inside the rule's expression too. */
export function setRuleParams(project: Project, files: Files, name: string, params: readonly ArgDecl[], mapping: ArgMapping): RefactorResult {
  return setPositionalArgs(project, files, 'rule', name, params, mapping)
}

export function renameCommand(project: Project, files: Files, from: string, to: string): RefactorResult {
  const file = declFile(project, 'commands', from)
  if (!file) return fail(`no command "${from}"`)
  if (!isIdent(to)) return fail(`"${to}" is not a valid command name`)
  if (project.schema.commands.has(to)) return fail(`"${to}" is already a command`)
  const c = new Changes(files)
  const n = c.merge(walkProject(project, files, { command: cmd => (cmd === from ? to : undefined) }, usersOf(project, 'commands', [from])))
  c.set(file, renameKey(c.get(file), 'commands', from, to))
  c.rewrote(n, `uses of ${from}`)
  return c.done()
}

/** A command's new argument list: every cmd action's argument map follows (renamed keys, dropped keys, placeholders for new ones). */
export function setCommandArgs(project: Project, files: Files, name: string, args: readonly ArgDecl[], mapping: ArgMapping): RefactorResult {
  const d = project.schema.commands.get(name)
  if (!d) return fail(`no command "${name}"`)
  const old = d.decl.args ?? []
  const problem = checkArgs(args, mapping, old)
  if (problem) return fail(problem)
  const c = new Changes(files)
  const notes: string[] = []
  const n = c.merge(walkProject(project, files, {
    cmdArgs: (cmd, given, at) => {
      if (cmd !== name) return undefined
      const out: Record<string, string> = {}
      const where = `${at.conversation ?? at.file} ${at.path}`
      mapping.forEach((m, i) => {
        const was = m === null ? undefined : given[old[m].name]
        if (was !== undefined) out[args[i].name] = was
        else if (m === null) { out[args[i].name] = literalFor(args[i].type, project); notes.push(`${where}: ${name} takes ${args[i].name}; put the value in (now ${out[args[i].name]})`) }
      })
      for (const [k, v] of Object.entries(given)) {
        const j = old.findIndex(a => a.name === k)
        if (j >= 0 && !mapping.includes(j)) notes.push(`${where}: dropped argument ${k} = ${v}`)
        if (j < 0) out[k] = v   // not an argument of the command: left for the validator to report
      }
      return out
    },
  }, usersOf(project, 'commands', [name])))
  c.set(d.file, setAt(c.get(d.file), `commands["${name}"].args`, args.length ? args.map(a => ({ ...a })) : undefined))
  c.rewrote(n, `uses of ${name}`)
  c.report.push(...notes)
  return c.done()
}

// ───────────────────────── check models ─────────────────────────

export function renameCheckModel(project: Project, files: Files, from: string, to: string): RefactorResult {
  const file = declFile(project, 'check_models', from)
  if (!file) return fail(`no check model "${from}"`)
  if (!isIdent(to)) return fail(`"${to}" is not a valid name`)
  if (project.schema.checkModels.has(to)) return fail(`"${to}" is already a check model`)
  const c = new Changes(files)
  const n = c.merge(walkProject(project, files, { checkModel: m => (m === from ? to : undefined) }, usersOf(project, 'checkModels', [from])))
  c.set(file, renameKey(c.get(file), 'check_models', from, to))
  c.rewrote(n, `Checks using ${from}`)
  return c.done()
}

/**
 * A check model's new outcome list (`mapping` as for arguments): renamed outcomes are renamed in the
 * model's pass / fail / auto and in every Check's outcome keys; a removed outcome's wire is dropped
 * from those Checks (reported); a new one becomes an open port on them (reported).
 */
export function setOutcomes(project: Project, files: Files, model: string, outcomes: readonly string[], mapping: ArgMapping): RefactorResult {
  const d = project.schema.checkModels.get(model)
  if (!d) return fail(`no check model "${model}"`)
  const old = d.decl.outcomes
  if (outcomes.length !== mapping.length) return fail('one mapping entry per outcome')
  if (outcomes.length < 2) return fail('a check model needs at least two outcomes')
  if (new Set(outcomes).size !== outcomes.length) return fail('an outcome is given twice')
  for (const o of outcomes) if (!isIdent(o)) return fail(`"${o}" is not a valid outcome name`)
  const rename = new Map<string, string>()
  mapping.forEach((m, i) => { if (m !== null) rename.set(old[m], outcomes[i]) })
  const removed = old.filter(o => !rename.has(o))
  const fresh = outcomes.filter((_, i) => mapping[i] === null)
  const c = new Changes(files)
  const notes: string[] = []
  const n = c.merge(walkProject(project, files, {
    outcomes: (m, given, at) => {
      if (m !== model) return undefined
      const out: Record<string, string> = {}
      for (const [k, v] of Object.entries(given)) {
        if (rename.has(k)) out[rename.get(k)!] = v
        else if (old.includes(k)) notes.push(`${at.conversation} ${at.uid}: dropped the ${k} wire (to ${v})`)
        else out[k] = v
      }
      return out
    },
  }, usersOf(project, 'checkModels', [model])))
  if (fresh.length) for (const r of project.index.uses.checkModels.get(model) ?? []) notes.push(`${r.conversation} ${r.uid}: new outcome${fresh.length === 1 ? '' : 's'} ${fresh.join(', ')} to wire`)
  const decl: CheckModelDecl = { ...d.decl, outcomes: [...outcomes] }
  const keep = (o: string | undefined) => (o === undefined ? undefined : rename.get(o))
  if (d.decl.pass !== undefined) { const p = keep(d.decl.pass); if (p) decl.pass = p; else delete decl.pass }
  if (d.decl.fail !== undefined) { const f = keep(d.decl.fail); if (f) decl.fail = f; else delete decl.fail }
  if (d.decl.auto) {
    const auto: Record<string, string> = {}
    for (const [k, v] of Object.entries(d.decl.auto)) if (rename.has(k)) auto[rename.get(k)!] = v
    if (Object.keys(auto).length) decl.auto = auto
    else delete decl.auto
  }
  if (removed.length) notes.unshift(`removed outcome${removed.length === 1 ? '' : 's'} ${removed.join(', ')}`)
  c.set(d.file, setAt(c.get(d.file), `check_models["${model}"]`, decl))
  c.rewrote(n, `Checks using ${model}`)
  c.report.push(...notes)
  return c.done()
}

// ───────────────────────── tags ─────────────────────────

const splitTag = (t: string, dispatch: boolean): [string, string] => (dispatch ? ['dispatch', t] : t.includes(':') ? [t.slice(0, t.indexOf(':')), t.slice(t.indexOf(':') + 1)] : ['', t])

export function renameTag(project: Project, files: Files, namespace: string, from: string, to: string): RefactorResult {
  const d = project.schema.tags.get(namespace)
  if (!d) return fail(`no tag namespace "${namespace}"`)
  if (!d.decl.includes(from)) return fail(`${namespace} has no tag "${from}"`)
  if (!isIdent(to)) return fail(`"${to}" is not a valid tag`)
  if (d.decl.includes(to)) return fail(`${namespace} already has "${to}"`)
  const c = new Changes(files)
  const n = c.merge(walkProject(project, files, {
    tag: (t, dispatch) => {
      const [ns, tag] = splitTag(t, dispatch)
      if (ns !== namespace || tag !== from) return undefined
      return dispatch ? to : `${ns}:${to}`
    },
  }, usersOf(project, 'tags', [`${namespace}:${from}`])))
  c.set(d.file, setAt(c.get(d.file), `tags["${namespace}"]`, d.decl.map(t => (t === from ? to : t))))
  c.rewrote(n, `uses of ${namespace}:${from}`)
  return c.done()
}

export function renameTagNamespace(project: Project, files: Files, from: string, to: string): RefactorResult {
  const d = project.schema.tags.get(from)
  if (!d) return fail(`no tag namespace "${from}"`)
  if (from === 'dispatch') return fail('the dispatch namespace is what dispatch reads; it cannot be renamed')
  if (!isIdent(to) || to === 'dispatch') return fail(`"${to}" is not a valid namespace`)
  if (project.schema.tags.has(to)) return fail(`"${to}" is already a namespace`)
  const c = new Changes(files)
  const n = c.merge(walkProject(project, files, {
    tag: (t, dispatch) => { const [ns, tag] = splitTag(t, dispatch); return !dispatch && ns === from ? `${to}:${tag}` : undefined },
  }, usersOf(project, 'tags', d.decl.map(t => `${from}:${t}`))))
  c.set(d.file, renameKey(c.get(d.file), 'tags', from, to))
  c.rewrote(n, `tags of ${from}`)
  return c.done()
}

// ───────────────────────── entity types and entities ─────────────────────────

export function renameEntityType(project: Project, files: Files, from: string, to: string): RefactorResult {
  const file = declFile(project, 'types', from)
  if (!file) return fail(`no entity type "${from}"`)
  if (!isIdent(to)) return fail(`"${to}" is not a valid type name`)
  if (taken(project, to) || project.schema.variables.has(to)) return fail(`"${to}" already means something else`)
  const c = new Changes(files)
  const n = c.merge(walkProject(project, files, {
    typeName: t => (t === `ref:${from}` ? `ref:${to}` : undefined),
    entityType: t => (t === from ? to : undefined),
  }))
  c.set(file, renameKey(c.get(file), 'types', from, to))
  c.rewrote(n, `uses of ${from}`)
  return c.done()
}

/** Rename an entity id everywhere: expressions and texts, speakers, ref literals, dispatch, scenario keys. */
export function renameEntity(project: Project, files: Files, from: string, to: string): RefactorResult {
  const d = project.entities.entries.get(from)
  if (!d) return fail(`no entity "${from}"`)
  if (!isIdent(to)) return fail(`"${to}" is not a valid entity id`)
  if (taken(project, to) || project.schema.variables.has(to) || [...project.schema.variables.keys()].some(v => v.split('.')[0] === to)) return fail(`"${to}" already means something else in expressions`)
  const c = new Changes(files)
  const isEntity = (r: Resolution, name: string, roles: ReadonlyMap<string, string>) =>
    (r.k === 'entity' || r.k === 'entity_variable' || r.k === 'entity_field') && r.entity === from && name.split('.')[0] === from && !roles.has(from)
  const hooks: Hooks = {
    name: (name, r, scope) => (isEntity(r, name, scope.roles) ? to + name.slice(from.length) : undefined),
    literal: (type, value) => (type.startsWith('ref:') && value === from ? to : undefined),
    entityRef: id => (id === from ? to : undefined),
  }
  const users = new Set<string>()
  for (const m of ['entities', 'speakers'] as const) for (const r of project.index.uses[m].get(from) ?? []) if (r.conversation) users.add(r.conversation)
  const n = c.merge(walkProject(project, files, hooks, {
    only: (a, f) => users.has(a) || f.dispatch?.entity === from || Object.values(f.params ?? {}).some(p => p.default === from),
  }))
  const file = c.get<EntitiesFile>(d.file)
  c.set(d.file, renameKey(file, 'entities', from, to))
  c.rewrote(n, `uses of ${from}`)
  return c.done()
}

// ───────────────────────── find usages ─────────────────────────

export type UsageTarget =
  | { kind: 'variable'; name: string }
  | { kind: 'entityVariable'; type: string; name: string }
  | { kind: 'field'; type: string; name: string }
  | { kind: 'enum'; name: string }
  | { kind: 'enumMember'; enum: string; member: string }
  | { kind: 'function'; name: string }
  | { kind: 'rule'; name: string }
  | { kind: 'command'; name: string }
  | { kind: 'checkModel'; name: string }
  | { kind: 'outcome'; model: string; name: string }
  | { kind: 'tag'; namespace: string; name: string }
  | { kind: 'entityType'; name: string }
  | { kind: 'entity'; id: string }

/** Every place a declaration is named (the walk the matching rename rewrites), in file order. */
export function findUsages(project: Project, files: Files, target: UsageTarget): Place[] {
  const out: Place[] = []
  const hit = (at: Place) => { out.push(at); return undefined }
  const t = target
  let hooks: Hooks = {}
  let opts: WalkOptions = {}
  switch (t.kind) {
    case 'variable': hooks = { name: (_n, r, _s, at) => (r.k === 'variable' && r.name === t.name ? hit(at) : undefined) }; opts = usersOf(project, 'variables', [t.name]); break
    case 'entityVariable': hooks = {
      name: (_n, r, _s, at) => (r.k === 'entity_variable' && r.entityType === t.type && r.variable === t.name ? hit(at) : undefined),
      entityMembers: (ty, m, v, at) => (ty === t.type && m === 'variables' && Object.hasOwn(v, t.name) ? hit(at) : undefined),
    }; opts = usersOf(project, 'entityVariables', [`${t.type}.${t.name}`]); break
    case 'field': hooks = {
      name: (_n, r, _s, at) => (r.k === 'entity_field' && r.entityType === t.type && r.field === t.name ? hit(at) : undefined),
    }; opts = usersOf(project, 'entityFields', [`${t.type}.${t.name}`]); break
    case 'enum': hooks = { name: (_n, r, _s, at) => (r.k === 'enum_member' && r.enumName === t.name ? hit(at) : undefined), typeName: (ty, at) => (ty === t.name ? hit(at) : undefined) }; break
    case 'enumMember': hooks = {
      name: (_n, r, _s, at) => (r.k === 'enum_member' && r.enumName === t.enum && r.member === t.member ? hit(at) : undefined),
      selectKey: (e, k, at) => (e === t.enum && k === t.member ? hit(at) : undefined),
      literal: (ty, v, at) => (ty === t.enum && v === t.member ? hit(at) : undefined),
    }; break
    case 'function': case 'rule': hooks = { call: (c, at) => (c.callee === t.name ? hit(at) : undefined) }; opts = usersOf(project, t.kind === 'function' ? 'functions' : 'rules', [t.name]); break
    case 'command': hooks = { command: (c, at) => (c === t.name ? hit(at) : undefined) }; opts = usersOf(project, 'commands', [t.name]); break
    case 'checkModel': hooks = { checkModel: (m, at) => (m === t.name ? hit(at) : undefined) }; opts = usersOf(project, 'checkModels', [t.name]); break
    case 'outcome': hooks = { outcomes: (m, o, at) => (m === t.model && Object.hasOwn(o, t.name) ? hit(at) : undefined) }; opts = usersOf(project, 'checkModels', [t.model]); break
    case 'tag': hooks = { tag: (tag, dispatch, at) => { const [ns, x] = splitTag(tag, dispatch); return ns === t.namespace && x === t.name ? hit(at) : undefined } }; opts = usersOf(project, 'tags', [`${t.namespace}:${t.name}`]); break
    case 'entityType': hooks = { typeName: (ty, at) => (ty === `ref:${t.name}` ? hit(at) : undefined), entityType: (ty, at) => (ty === t.name ? hit(at) : undefined) }; break
    case 'entity': {
      hooks = {
        name: (n, r, scope, at) => ((r.k === 'entity' || r.k === 'entity_variable' || r.k === 'entity_field') && r.entity === t.id && n.split('.')[0] === t.id && !scope.roles.has(t.id) ? hit(at) : undefined),
        literal: (ty, v, at) => (ty.startsWith('ref:') && v === t.id ? hit(at) : undefined),
        entityRef: (id, at) => (id === t.id ? hit(at) : undefined),
      }
      const users = new Set<string>()
      for (const m of ['entities', 'speakers'] as const) for (const r of project.index.uses[m].get(t.id) ?? []) if (r.conversation) users.add(r.conversation)
      opts = { only: (a, f) => users.has(a) || f.dispatch?.entity === t.id || Object.values(f.params ?? {}).some(p => p.default === t.id) }
      break
    }
  }
  walkProject(project, files, hooks, opts)
  return out
}

/** A declaration's literal default for a type, as JSON (a new variable's default, a new field's value). */
export function defaultLiteral(project: Project, type: string): JsonScalar {
  const src = literalFor(type, project)
  if (src === 'true') return false
  if (src === "''") return ''
  if (/^-?\d+(\.\d+)?$/.test(src)) return Number(src)
  const r = resolveName(src, globalScope(project))
  if (r.k === 'enum_member') return r.member
  if (r.k === 'entity') return r.entity === 'pc' ? project.entities.player ?? '' : r.entity
  return src
}

/** The files of a kind (schema, entities, rules), sorted: where a new declaration may go. */
export function filesOfKind(files: Files, kind: 'schema' | 'entities' | 'rules'): string[] {
  return paths(files, kind).sort()
}

