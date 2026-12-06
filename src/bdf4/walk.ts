/*
 * bdf4/walk.ts — visit (and optionally rewrite) every place in a project that
 * names a declaration, in the scope the validator checks it in.
 *
 * The declaration refactorings (refactor-decl.ts: rename a variable, an enum
 * member, a function, a command argument, an entity, a tag, …) and find
 * usages walk the same list from here, so a place that names something is
 * found and rewritten in one place:
 *
 *   conversations   every expression and text (sites.ts) — names, calls and
 *                   a select's case keys over an enum —, set targets,
 *                   speakers, command names and their argument maps, the
 *                   dispatch entity and tags, node / variant / option tags,
 *                   a Check's model and outcome keys, the declared types of
 *                   partner, roles and params, param defaults
 *   layouts         scenarios: partner, roles, variable keys and values,
 *                   function keys (calls written as source), seen keys'
 *                   entities, registered entities (type, fields, variables)
 *   schema          variable / per-entity variable types, defaults, mocks;
 *                   function argument and return types, mocks; command
 *                   argument types; check model expressions; entity field types
 *   rules           parameter and return types, the expression
 *   entities        each entity's type, field values, variable overrides
 *
 * Hooks receive what a place names (with its resolution, for names) and
 * return a replacement, or undefined to keep it. Expressions and texts are
 * rewritten on their parsed source at the exact spans of what changes (a
 * call's argument list is rebuilt from its arguments' own, rewritten, text),
 * so spacing, literals and look-alike names are kept byte for byte. A hook
 * that only records and never returns anything is a search (findUsages).
 *
 * Names are resolved in the project as it is BEFORE the change: a
 * refactoring changes a declaration and rewrites its uses in one result.
 * `only` restricts which conversation files are visited (the index already
 * knows who uses a variable); layouts with scenarios and every schema,
 * entities and rules file are always visited.
 */

import { at as pathAt } from './diagnostics'
import { classifyPath, conversationAddress } from './files'
import { parseExpr, type Expr } from './expr'
import { conversationScopes, globalScope, ruleScope, type Project } from './model'
import { getAt, renameKey, setAt } from './paths'
import { applyEdits, type Edit } from './rewrite'
import { resolveName, T, type Resolution, type Scope, type Ty } from './scope'
import { actionsOf, sitesOf, tagListsOf } from './sites'
import { forEachTextExpr, parseText } from './text'
import { checkParsed } from './typecheck'
import type { ConversationFile, EntitiesFile, JsonScalar, LayoutFile, RulesFile, SchemaFile, StringsFile, TypeName } from './types'
import { sourceRev } from './locales'
import { stringsTarget } from './files'
import { linesOf } from './sites'
import { scenarioEntities } from './validate-layout'

export type Files = Readonly<Record<string, unknown>>

/** Where a visited place is. */
export interface Place {
  file: string
  /** member path in the file (diagnostic paths) */
  path: string
  conversation?: string
  rule?: string
  /** the node concerned, inside a conversation */
  uid?: string
  /** the source the place holds (an expression or text), for showing a usage */
  src?: string
}

export interface CallInfo {
  callee: string
  /** each argument's source, already rewritten */
  args: string[]
}

export interface Hooks {
  /** a name in an expression or text, a set target, a speaker or a scenario variable key */
  name?(name: string, r: Resolution, scope: Scope, at: Place, argOf?: string): string | undefined
  /** a call (function or rule) in an expression or text, or a scenario function key */
  call?(call: CallInfo, at: Place): { callee?: string; args?: string[] } | undefined
  /** a case key of a text's select over a value of enum `enumName` */
  selectKey?(enumName: string, key: string, at: Place): string | undefined
  /** a cmd action's command name */
  command?(name: string, at: Place): string | undefined
  /** a cmd action's argument map (keys are the command's argument names) */
  cmdArgs?(cmd: string, args: Readonly<Record<string, string>>, at: Place): Record<string, string> | undefined
  /** a JSON literal of a declared type: default, mock, param default, entity field, override, scenario value */
  literal?(type: TypeName, value: JsonScalar, at: Place): JsonScalar | undefined
  /** a type name (variable, field, argument, return, partner, role and param types) */
  typeName?(type: TypeName, at: Place): TypeName | undefined
  /** an entity's (or a registered entity's) type, or a dispatch entity naming a type */
  entityType?(name: string, at: Place): string | undefined
  /** an entity id outside expressions: a dispatch entity, the entity of a seen key */
  entityRef?(id: string, at: Place): string | undefined
  /** a tag: bare in dispatch.tags, <namespace>:<tag> elsewhere */
  tag?(tag: string, dispatch: boolean, at: Place): string | undefined
  /** a Check's model */
  checkModel?(name: string, at: Place): string | undefined
  /** a Check's outcome map (keys are its model's outcomes) */
  outcomes?(model: string, outcomes: Readonly<Record<string, string>>, at: Place): Record<string, string> | undefined
  /** an entity's field map or variable overrides (keys are names declared on its type) — also for registered entities */
  entityMembers?(type: string, member: 'fields' | 'variables', values: Readonly<Record<string, JsonScalar>>, at: Place): Record<string, JsonScalar> | undefined
}

export interface WalkOptions {
  /** visit only the conversations this accepts (their layouts are visited when they hold scenarios) */
  only?: (address: string, file: ConversationFile) => boolean
}

/** Walk the project; returns the files a rewriting walk changed (path → new value). */
export function walkProject(project: Project, files: Files, hooks: Hooks, opts: WalkOptions = {}): Record<string, unknown> {
  const changes: Record<string, unknown> = {}
  for (const path of Object.keys(files).sort()) {
    const kind = classifyPath(path)
    if (!kind || kind.misplaced) continue
    const value = files[path]
    if (value === null || typeof value !== 'object') continue
    let next: unknown = value
    switch (kind.kind) {
      case 'conversation': {
        const address = conversationAddress(path)
        if (opts.only && !opts.only(address, value as ConversationFile)) continue
        next = walkConversation(project, path, address, value as ConversationFile, hooks)
        break
      }
      case 'layout': next = walkLayout(project, files, path, value as LayoutFile, hooks); break
      case 'schema': next = walkSchema(project, path, value as SchemaFile, hooks); break
      case 'rules': next = walkRules(project, path, value as RulesFile, hooks); break
      case 'entities': next = walkEntities(project, path, value as EntitiesFile, hooks); break
      case 'strings': next = walkStrings(project, files, changes, path, value as StringsFile, hooks, opts); break
      default: break
    }
    if (next !== value) changes[path] = next
  }
  return changes
}

// ───────────────────────── expressions and texts ─────────────────────────

/** The children of an AST node whose spans lie inside it, in source order. */
function children(e: Expr): Expr[] {
  switch (e.k) {
    case 'call': return e.args
    case 'unary': return [e.operand]
    case 'binary': return [e.left, e.right]
    case 'cond': return [e.test, e.then, e.else]
    default: return []
  }
}

/** The (rewritten) source of one AST node: its own text with every rewritten child spliced in. */
function emit(src: string, e: Expr, scope: Scope, hooks: Hooks, at: Place, argOf?: string): string {
  if (e.k === 'name') {
    const r = hooks.name?.(e.name, resolveName(e.name, scope), scope, at, argOf)
    return r ?? e.name
  }
  const kids = children(e)
  const args = e.k === 'call' ? e.args.map(a => emit(src, a, scope, hooks, at, e.callee)) : null
  if (e.k === 'call' && hooks.call) {
    const r = hooks.call({ callee: e.callee, args: args! }, at)
    if (r && (r.args !== undefined || r.callee !== undefined)) {
      if (r.args !== undefined) return `${r.callee ?? e.callee}(${r.args.join(', ')})`
      // keep the argument list's own spacing; only the callee changes
      return src.slice(e.span.start, e.calleeSpan.start) + r.callee + spliced(src, { start: e.calleeSpan.end, end: e.span.end }, e.args, args!)
    }
  }
  const texts = args ?? kids.map(k => emit(src, k, scope, hooks, at))
  return spliced(src, e.span, kids, texts)
}

/** The source of `span` with each child's span replaced by its new text. */
function spliced(src: string, span: { start: number; end: number }, kids: readonly Expr[], texts: readonly string[]): string {
  let out = ''
  let pos = span.start
  kids.forEach((k, i) => {
    if (k.span.start < pos || k.span.end > span.end) return
    out += src.slice(pos, k.span.start) + texts[i]
    pos = k.span.end
  })
  return out + src.slice(pos, span.end)
}

/** Rewrite an expression source with the hooks; unparseable sources come back unchanged. */
export function rewriteExprWith(src: string, scope: Scope, hooks: Hooks, at: Place): string {
  const p = parseExpr(src)
  if (!p.ok) return src
  const inner = emit(src, p.expr, scope, hooks, { ...at, src })
  return src.slice(0, p.expr.span.start) + inner + src.slice(p.expr.span.end)
}

/** Rewrite every placeholder of a line text (and a select's keys over an enum); unparseable texts come back unchanged. */
export function rewriteTextWith(src: string, scope: Scope, hooks: Hooks, at: Place): string {
  const p = parseText(src)
  if (p.diagnostics.length) return src
  const edits: Edit[] = []
  const place = { ...at, src }
  forEachTextExpr(p.parts, part => {
    const text = emit(part.src, part.expr, scope, hooks, place)
    const whole = part.src.slice(0, part.expr.span.start) + text + part.src.slice(part.expr.span.end)
    if (whole !== part.src) edits.push({ span: { start: part.at, end: part.at + part.src.length }, text: whole })
    if (part.k === 'select' && hooks.selectKey) {
      const t: Ty = checkParsed(part.expr, scope).type
      if (t.k === 'enum') {
        for (const c of part.cases) {
          if (c.key === 'other') continue
          const k = hooks.selectKey(t.name, c.key, place)
          if (k !== undefined && k !== c.key) edits.push({ span: c.keySpan, text: k })
        }
      }
    }
  })
  return edits.length ? applyEdits(src, edits) : src
}

/** A bare name (set target, speaker, scenario variable key) through the name hook. */
function rewriteName(name: string, scope: Scope, hooks: Hooks, at: Place): string {
  return hooks.name?.(name, resolveName(name, scope), scope, { ...at, src: name }) ?? name
}

// ───────────────────────── files ─────────────────────────

/** A small working copy of one file value: setAt on write, `value` is the original until something changes. */
class Draft<T> {
  value: T
  constructor(v: T) { this.value = v }
  set(path: string, v: unknown): void { if (getAt(this.value, path) !== v) this.value = setAt(this.value, path, v) }
  /** replace a map at `path` with a rebuilt one when it differs */
  map(path: string, next: Record<string, unknown> | undefined, prev: Readonly<Record<string, unknown>>): void {
    if (!next) return
    const a = Object.entries(prev), b = Object.entries(next)
    if (a.length === b.length && a.every(([k, v]) => next[k] === v)) return
    this.value = setAt(this.value, path, next)
  }
}

function mapKeys<V>(m: Readonly<Record<string, V>>, f: (k: string) => string): Record<string, V> {
  const out: Record<string, V> = {}
  for (const [k, v] of Object.entries(m)) out[f(k)] = v
  return out
}

function walkConversation(project: Project, path: string, address: string, file: ConversationFile, hooks: Hooks): ConversationFile {
  const d = new Draft(file)
  const scopes = conversationScopes(project, file)
  const place = (p: string, uid?: string): Place => ({ file: path, path: p, conversation: address, ...(uid ? { uid } : {}) })
  for (const site of sitesOf(file)) {
    const scope = site.node ? scopes.node(site.node) : scopes.dispatch
    const at = place(site.path, site.node?.uid)
    switch (site.k) {
      case 'expr': d.set(site.path, rewriteExprWith(site.src, scope, hooks, at)); break
      case 'text': d.set(site.path, rewriteTextWith(site.src, scope, hooks, at)); break
      case 'set_target': case 'speaker': d.set(site.path, rewriteName(site.name, scope, hooks, at)); break
      case 'command': { const n = hooks.command?.(site.name, at); if (n !== undefined) d.set(site.path, n); break }
    }
  }
  if (hooks.cmdArgs) {
    for (const { action, path: ap, node } of actionsOf(file)) {
      if (action.cmd === undefined) continue
      const args = action.args ?? {}
      const next = hooks.cmdArgs(action.cmd, args, place(pathAt(ap, 'args'), node.uid))
      if (next) d.map(pathAt(ap, 'args'), Object.keys(next).length ? next : undefined, args)
      if (next && !Object.keys(next).length && Object.keys(args).length) d.set(pathAt(ap, 'args'), undefined)
    }
  }
  const dispatch = file.dispatch
  if (dispatch?.entity !== undefined) {
    const at = place('dispatch.entity')
    const n = project.entities.entries.has(dispatch.entity) ? hooks.entityRef?.(dispatch.entity, at) : hooks.entityType?.(dispatch.entity, at)
    if (n !== undefined) d.set('dispatch.entity', n)
  }
  if (hooks.tag) {
    for (const list of tagListsOf(file)) {
      list.tags.forEach((t, i) => {
        const n = hooks.tag!(t, list.dispatch, place(pathAt(list.path, i), list.uid))
        if (n !== undefined) d.set(pathAt(list.path, i), n)
      })
    }
  }
  file.nodes.forEach((n, i) => {
    if (n.type !== 'check') return
    const np = pathAt('nodes', i)
    const m = hooks.checkModel?.(n.model, place(pathAt(np, 'model'), n.uid))
    if (m !== undefined) d.set(pathAt(np, 'model'), m)
    if (hooks.outcomes && n.outcomes) {
      const next = hooks.outcomes(n.model, n.outcomes, place(pathAt(np, 'outcomes'), n.uid))
      if (next) { if (Object.keys(next).length) d.map(pathAt(np, 'outcomes'), next, n.outcomes); else d.set(pathAt(np, 'outcomes'), undefined) }
    }
  })
  if (file.partner !== undefined) { const t = hooks.typeName?.(file.partner, place('partner')); if (t !== undefined) d.set('partner', t) }
  for (const [role, t] of Object.entries(file.roles ?? {})) { const n = hooks.typeName?.(t, place(pathAt('roles', role))); if (n !== undefined) d.set(pathAt('roles', role), n) }
  for (const [name, p] of Object.entries(file.params ?? {})) {
    const pp = pathAt('params', name)
    const t = hooks.typeName?.(p.type, place(pathAt(pp, 'type')))
    if (t !== undefined) d.set(pathAt(pp, 'type'), t)
    if (p.default !== undefined) { const v = hooks.literal?.(p.type, p.default, place(pathAt(pp, 'default'))); if (v !== undefined) d.set(pathAt(pp, 'default'), v) }
  }
  return d.value
}

function walkLayout(project: Project, files: Files, path: string, layout: LayoutFile, hooks: Hooks): LayoutFile {
  if (!layout.scenarios?.length) return layout
  const convPath = path.slice(0, -'.layout.json'.length) + '.conv.json'
  const conv = files[convPath] as ConversationFile | undefined
  if (!conv || typeof conv !== 'object') return layout
  const address = conversationAddress(convPath)
  const base = conversationScopes(project, conv).base
  const d = new Draft(layout)
  layout.scenarios.forEach((s, si) => {
    const sp = pathAt('scenarios', si)
    const scope: Scope = { ...base, entities: scenarioEntities(project.entities, s) }
    const place = (p: string): Place => ({ file: path, path: p, conversation: address, uid: s.uid })
    if (s.partner !== undefined && conv.partner !== undefined) {
      const v = hooks.literal?.(conv.partner, s.partner, place(pathAt(sp, 'partner')))
      if (v !== undefined) d.set(pathAt(sp, 'partner'), v)
    }
    for (const [role, id] of Object.entries(s.roles ?? {})) {
      const t = conv.roles?.[role]
      const v = t !== undefined ? hooks.literal?.(t, id, place(pathAt(pathAt(sp, 'roles'), role))) : undefined
      if (v !== undefined) d.set(pathAt(pathAt(sp, 'roles'), role), v)
    }
    if (s.variables) {
      const vars = s.variables
      let next: Record<string, JsonScalar> = {}
      for (const [key, value] of Object.entries(vars)) {
        const at = place(pathAt(pathAt(sp, 'variables'), key))
        const r = resolveName(key, scope)
        const k = rewriteName(key, scope, hooks, at)
        const type = r.k === 'variable' || r.k === 'entity_variable' ? r.decl.type : undefined
        const v = type !== undefined ? hooks.literal?.(type, value, at) ?? value : value
        next[k] = v
      }
      if (Object.keys(next).length !== Object.keys(vars).length) next = vars as Record<string, JsonScalar>  // a rename onto an existing key: keep (the validator reports the clash)
      d.map(pathAt(sp, 'variables'), next, vars)
    }
    if (s.functions) {
      const fns = s.functions
      const next = mapKeys(fns, key => rewriteExprWith(key, scope, hooks, place(pathAt(pathAt(sp, 'functions'), key))))
      if (Object.keys(next).length === Object.keys(fns).length) d.map(pathAt(sp, 'functions'), next, fns)
    }
    if (hooks.entityRef && s.seen) {
      s.seen.forEach((key, i) => {
        const a = key.indexOf('@')
        if (a < 0) return
        const n = hooks.entityRef!(key.slice(a + 1), place(pathAt(pathAt(sp, 'seen'), i)))
        if (n !== undefined) d.set(pathAt(pathAt(sp, 'seen'), i), `${key.slice(0, a)}@${n}`)
      })
    }
    s.entities?.forEach((e, i) => {
      const ep = pathAt(pathAt(sp, 'entities'), i)
      walkEntityBody(project, e, ep, place, d, hooks)
    })
  })
  return d.value
}

/** An entity's (or a registered entity's) type, field values and variable overrides. */
function walkEntityBody(project: Project, e: { type: string; fields?: Record<string, JsonScalar>; variables?: Record<string, JsonScalar> }, ep: string, place: (p: string) => Place, d: Draft<unknown>, hooks: Hooks): void {
  const type = project.schema.types.get(e.type)?.decl
  for (const [member, values] of [['fields', e.fields], ['variables', e.variables]] as const) {
    if (!values) continue
    const mp = pathAt(ep, member)
    for (const [k, v] of Object.entries(values)) {
      const t = member === 'fields' ? type?.fields?.[k] : type?.variables?.[k]?.type
      const n = t !== undefined ? hooks.literal?.(t, v, place(pathAt(mp, k))) : undefined
      if (n !== undefined) d.set(pathAt(mp, k), n)
    }
    const current = getAt(d.value, mp) as Record<string, JsonScalar>
    const next = hooks.entityMembers?.(e.type, member, current, place(mp))
    if (next) d.map(mp, next, current)
  }
  const t = hooks.entityType?.(e.type, place(pathAt(ep, 'type')))
  if (t !== undefined) d.set(pathAt(ep, 'type'), t)
}

function walkSchema(project: Project, path: string, schema: SchemaFile, hooks: Hooks): SchemaFile {
  const d = new Draft(schema)
  const place = (p: string): Place => ({ file: path, path: p })
  const typeAt = (p: string, t: string) => { const n = hooks.typeName?.(t, place(p)); if (n !== undefined) d.set(p, n) }
  const variable = (vp: string, v: { type: string; default?: JsonScalar; mock?: JsonScalar }) => {
    typeAt(pathAt(vp, 'type'), v.type)
    for (const m of ['default', 'mock'] as const) {
      const value = v[m]
      if (value === undefined) continue
      const n = hooks.literal?.(v.type, value, place(pathAt(vp, m)))
      if (n !== undefined) d.set(pathAt(vp, m), n)
    }
  }
  for (const [name, v] of Object.entries(schema.variables ?? {})) variable(pathAt('variables', name), v)
  const global = globalScope(project)
  for (const [name, f] of Object.entries(schema.functions ?? {})) {
    const fp = pathAt('functions', name)
    f.args?.forEach((a, i) => typeAt(pathAt(pathAt(pathAt(fp, 'args'), i), 'type'), a.type))
    typeAt(pathAt(fp, 'returns'), f.returns)
    if (f.mock !== undefined) d.set(pathAt(fp, 'mock'), rewriteExprWith(f.mock, global, hooks, place(pathAt(fp, 'mock'))))
  }
  for (const [name, c] of Object.entries(schema.commands ?? {})) {
    c.args?.forEach((a, i) => typeAt(pathAt(pathAt(pathAt(pathAt('commands', name), 'args'), i), 'type'), a.type))
  }
  for (const [name, m] of Object.entries(schema.check_models ?? {})) {
    const mp = pathAt('check_models', name)
    const locals = new Map<string, Ty>([['input', T.float], ['difficulty', T.float]])
    if (m.roll !== undefined) locals.set('roll', T.int)
    const scope = globalScope(project, locals)
    d.set(pathAt(mp, 'compare'), rewriteExprWith(m.compare, scope, hooks, place(pathAt(mp, 'compare'))))
    for (const [o, src] of Object.entries(m.auto ?? {})) d.set(pathAt(pathAt(mp, 'auto'), o), rewriteExprWith(src, scope, hooks, place(pathAt(pathAt(mp, 'auto'), o))))
  }
  for (const [name, t] of Object.entries(schema.types ?? {})) {
    const tp = pathAt('types', name)
    for (const [f, ft] of Object.entries(t.fields ?? {})) typeAt(pathAt(pathAt(tp, 'fields'), f), ft)
    for (const [v, decl] of Object.entries(t.variables ?? {})) variable(pathAt(pathAt(tp, 'variables'), v), decl)
  }
  return d.value
}

function walkRules(project: Project, path: string, file: RulesFile, hooks: Hooks): RulesFile {
  const d = new Draft(file)
  for (const [name, r] of Object.entries(file.rules)) {
    const rp = pathAt('rules', name)
    const place = (p: string): Place => ({ file: path, path: p, rule: name })
    r.params?.forEach((p, i) => { const n = hooks.typeName?.(p.type, place(pathAt(pathAt(pathAt(rp, 'params'), i), 'type'))); if (n !== undefined) d.set(pathAt(pathAt(pathAt(rp, 'params'), i), 'type'), n) })
    const t = hooks.typeName?.(r.returns, place(pathAt(rp, 'returns')))
    if (t !== undefined) d.set(pathAt(rp, 'returns'), t)
    d.set(pathAt(rp, 'expr'), rewriteExprWith(r.expr, ruleScope(project, r), hooks, place(pathAt(rp, 'expr'))))
  }
  return d.value
}

function walkEntities(project: Project, path: string, file: EntitiesFile, hooks: Hooks): EntitiesFile {
  const d = new Draft<unknown>(file)
  for (const [id, e] of Object.entries(file.entities)) {
    const ep = pathAt('entities', id)
    walkEntityBody(project, e, ep, p => ({ file: path, path: p }), d, hooks)
  }
  return d.value as EntitiesFile
}

/**
 * A conversation's translations: each text is rewritten like its source line (in the line's scope).
 * A translation that was current keeps being current when the walk rewrote its source line too (a
 * rename is not a change of meaning): its source_rev follows the rewritten source.
 */
function walkStrings(project: Project, files: Files, changes: Readonly<Record<string, unknown>>, path: string, file: StringsFile, hooks: Hooks, opts: WalkOptions): StringsFile {
  const t = stringsTarget(path)
  if (!t) return file
  const convPath = `dialogue/${t.address}.conv.json`
  const before = files[convPath] as ConversationFile | undefined
  if (!before || typeof before !== 'object' || (opts.only && !opts.only(t.address, before))) return file
  const after = (changes[convPath] ?? before) as ConversationFile
  const oldLines = new Map<string, { text: string; node: ConversationFile['nodes'][number] }>()
  for (const { line, node } of linesOf(before)) oldLines.set(line.uid, { text: line.text, node })
  const newText = new Map<string, string>()
  for (const { line } of linesOf(after)) newText.set(line.uid, line.text)
  const scopes = conversationScopes(project, before)
  const d = new Draft(file)
  for (const [uid, tr] of Object.entries(file.strings)) {
    const line = oldLines.get(uid)
    if (!line) continue
    const p = pathAt(pathAt('strings', uid), 'text')
    d.set(p, rewriteTextWith(tr.text, scopes.node(line.node), hooks, { file: path, path: p, conversation: t.address, uid: line.node.uid }))
    const now = newText.get(uid)
    if (now !== undefined && now !== line.text && tr.source_rev === sourceRev(line.text)) d.set(pathAt(pathAt('strings', uid), 'source_rev'), sourceRev(now))
  }
  return d.value
}

/** Rename a key of the map at `path` in a file value (renameKey, re-exported for refactorings). */
export { renameKey }
