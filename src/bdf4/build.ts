/*
 * bdf4/build.ts — compile a loaded project into a JSON pack (spec §10.3).
 *
 *   buildPack(project)                  → { ok: true, pack } | { ok: false, diagnostics }
 *   buildPack(project, { debug: true }) → the same pack, with every compiled
 *                                         expression and text keeping its source as `src`
 *
 * A project with any error-severity diagnostic is refused (its errors are
 * returned): the runtime may assume a pack is well-typed and well-routed,
 * and only has to survive packs that are stale or hand-edited.
 *
 * Every expression and text is compiled (compile.ts → compiled.ts) in the
 * scope the validator checked it in, so a runtime evaluates resolved,
 * typed nodes and never parses (spec §10.3.1). What is kept: the schema
 * minus docs (variable and function mocks stay, so Playtest runs from the
 * very pack a game ships; function mocks and check-model conditions are
 * compiled), the entities minus notes, and every conversation as a chunk whose
 * nodes are the source nodes minus notes, text and translator context.
 * Text goes to the source-locale string table, compiled. Layout files,
 * scenarios and tests are not built. The index adds address → uid, the
 * dispatch index (the order indexes.ts sorts candidates in, `when`
 * compiled) and node/line uid → conversation uid.
 *
 * Objects of a fixed shape are built member by member in canonical order
 * (shapes.ts for declarations; the order below for nodes); every user-keyed
 * map is written in ascending key order (sortedMap); anything whose order is
 * meaning is an array (spec §10.3): args and params as lists of { name, type
 * }, a command action's arguments in declaration order and a Call's or Jump's
 * in ascending name order as lists of { name, value }. Nothing depends on the
 * key order of the source files, so the pack is byte-identical whatever it
 * was (a test builds Wayside with every object's keys shuffled).
 */

import type { CRoot, CText, Memory } from './compiled'
import { targetLocales } from './locales'
import { linesOf } from './sites'
import { compileActor, compileAssignment, compileExpression, compileText, type CompileEnv } from './compile'
import { hasErrors, type Diagnostic } from './diagnostics'
import { isJsonObject, type JsonValue } from './json'
import { conversationScopes, globalScope, memoryOf, ruleScope, type Project } from './model'
import {
  PACK_FORMAT, PACK_VERSION, type Pack, type PackAction, type PackCheckModel, type PackChunk, type PackDispatch, type PackFunction,
  type PackArg, type PackIndex, type PackNode, type PackOption, type PackInclude, type PackRule, type PackSchema,
} from './pack'
import type { Scope, Ty } from './scope'
import { SHAPES, type Field, type ShapeName } from './shapes'
import { isEmptyCollection } from './structure'
import { T } from './ty'
import type { Action, Node, Uid } from './types'
import { validateProject } from './validate'

export interface BuildOptions {
  /** keep each compiled expression's and text's source as `src` (Playtest); runtimes ignore it */
  debug?: boolean
}

export type BuildResult = { ok: true; pack: Pack } | { ok: false; diagnostics: Diagnostic[] }

export function buildPack(project: Project, opts: BuildOptions = {}): BuildResult {
  const diagnostics = validateProject(project)
  if (hasErrors(diagnostics)) return { ok: false, diagnostics: diagnostics.filter(d => d.severity === 'error') }
  const debug = opts.debug === true
  const memory = (uid: string): Memory => memoryOf(project, uid)
  const envFor = (scope: Scope): CompileEnv => ({ scope, memoryOf: memory, debug })

  const decls = <T>(m: ReadonlyMap<string, { decl: unknown }>, shape: ShapeName, over: (name: string, d: Record<string, JsonValue>) => T = (_, d) => d as T): Record<string, T> =>
    sortedMap(Object.fromEntries([...m].map(([name, d]) => [name, over(name, compact(d.decl as JsonValue, { k: 'shape', shape }) as Record<string, JsonValue>)])))
  const constEnv = envFor(globalScope(project))
  const schema: PackSchema = {
    enums: decls(project.schema.enums, 'enum'),
    variables: decls(project.schema.variables, 'variable'),
    functions: decls(project.schema.functions, 'function', (_, d): PackFunction => ({
      ...(d as unknown as PackFunction), ...(typeof d.mock === 'string' ? { mock: compileExpression(d.mock, constEnv) } : {}),
    })),
    commands: decls(project.schema.commands, 'command'),
    check_models: decls(project.schema.checkModels, 'check_model', (_, d): PackCheckModel => {
      const locals = new Map<string, Ty>([['input', T.float], ['difficulty', T.float]])
      if (typeof d.roll === 'string') locals.set('roll', T.int)
      const env = envFor(globalScope(project, locals))
      const auto = d.auto as Record<string, string> | undefined
      return {
        ...(d as unknown as PackCheckModel),
        compare: compileExpression(d.compare as string, env),
        ...(auto ? { auto: sortedMap(Object.fromEntries(Object.entries(auto).map(([o, src]) => [o, compileExpression(src, env)]))) } : {}),
      }
    }),
    types: decls(project.schema.types, 'entity_type'),
  }

  const chunks: Record<Uid, PackChunk> = {}
  const strings: Record<Uid, Record<Uid, CText>> = {}
  const targets = targetLocales(project)
  const translated: Record<string, Record<Uid, Record<Uid, CText>>> = Object.fromEntries(targets.map(l => [l, {}]))
  const conversations: Record<string, Uid> = {}
  const dispatchWhen = new Map<Uid, CRoot>()
  for (const conv of project.conversations) {
    const f = conv.file
    conversations[conv.address] = f.uid
    const scopes = conversationScopes(project, f)
    const hasParams = f.params && Object.keys(f.params).length > 0
    const table: Record<Uid, CText> = {}
    const nodes = f.nodes.map(n => compileNode(n, envFor(scopes.node(n)), project, table))
    chunks[f.uid] = {
      uid: f.uid,
      address: conv.address,
      kind: f.kind ?? 'scene',
      ...(scopes.base.partner !== null ? { partner: scopes.base.partner } : {}),
      ...(f.memory === 'per_partner' ? { memory: 'per_partner' as const } : {}),
      ...(f.interrupt === 'suspend' || f.interrupt === 'never' ? { interrupt: f.interrupt } : {}),
      ...(f.on_resume !== undefined ? { on_resume: f.on_resume } : {}),
      ...(f.roles && Object.keys(f.roles).length ? { roles: sortedMap(f.roles) } : {}),
      ...(hasParams ? { params: compact(f.params as unknown as JsonValue, { k: 'map', of: { k: 'shape', shape: 'param' }, keys: 'ident' }) as PackChunk['params'] } : {}),
      entries: sortedMap(f.entries),
      nodes,
    }
    strings[f.uid] = sortedMap(table)
    // translations: each listed locale's table holds the lines translated into it (the runtime falls back to the source per line)
    const nodeOfLine = new Map<Uid, Node>()
    for (const { line, node } of linesOf(f)) nodeOfLine.set(line.uid, node)
    // every conversation gets a table in every listed locale (empty when nothing is translated), so a port never reads a missing file
    for (const l of targets) {
      const t = (project.translations.get(conv.address) ?? []).find(x => x.locale === l)
      const tt: Record<Uid, CText> = {}
      for (const [uid, tr] of Object.entries(t?.file.strings ?? {})) {
        const node = nodeOfLine.get(uid)
        if (node) tt[uid] = compileText(tr.text, envFor(scopes.node(node)))
      }
      translated[l][f.uid] = sortedMap(tt)
    }
    if (f.dispatch?.when !== undefined) dispatchWhen.set(f.uid, compileExpression(f.dispatch.when, envFor(scopes.dispatch)))
  }

  const dispatch: Record<string, PackDispatch[]> = {}
  for (const tag of [...project.index.dispatch.keys()].sort()) {
    dispatch[tag] = project.index.dispatch.get(tag)!.map(c => {
      const when = dispatchWhen.get(c.conversation.file.uid)
      const d: PackDispatch = {
        conversation: c.conversation.file.uid,
        ...(c.entity !== undefined ? { entity: c.entity } : {}),
        specificity: c.specificity,
        priority: c.priority,
        ...(when !== undefined ? { when } : {}),
      }
      return d
    })
  }

  const uids: Record<Uid, Uid> = {}
  const homes: [Uid, Uid][] = [
    ...[...project.index.nodeByUid].map(([u, h]) => [u, h.conversation.file.uid] as [Uid, Uid]),
    ...[...project.index.lineByUid].map(([u, h]) => [u, h.conversation.file.uid] as [Uid, Uid]),
  ]
  for (const [u, c] of homes.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) uids[u] = c

  const entities = sortedMap(Object.fromEntries([...project.entities.entries].map(([id, d]) =>
    [id, compact(d.decl as unknown as JsonValue, { k: 'shape', shape: 'entity' })]))) as unknown as PackIndex['entities']

  const rules: Record<string, PackRule> = {}
  for (const name of [...project.schema.rules.keys()].sort(byCodePoint)) {
    const { decl } = project.schema.rules.get(name)!
    rules[name] = {
      ...(decl.params?.length ? { params: decl.params.map(p => ({ name: p.name, type: p.type })) } : {}),
      returns: decl.returns,
      expr: compileExpression(decl.expr, envFor(ruleScope(project, decl))),
    }
  }

  const locale = project.config?.source_locale ?? 'en'
  const index: PackIndex = {
    format: PACK_FORMAT, version: PACK_VERSION,
    name: project.config?.name ?? '',
    source_locale: locale,
    locales: [locale, ...targets],
    schema, entities, conversations, dispatch, uids, rules,
  }
  return { ok: true, pack: { index, chunks, strings: { [locale]: strings, ...translated } } }
}

/** One node, every expression compiled in `env`; its lines' texts go to `table`. Members in canonical order. */
function compileNode(n: Node, env: CompileEnv, project: Project, table: Record<Uid, CText>): PackNode {
  const expr = (src: string | undefined) => (src === undefined ? undefined : compileExpression(src, env))
  const opt = <K extends string, V>(k: K, v: V | undefined): { [P in K]?: V } => (v === undefined || isEmptyCollection(v as JsonValue) ? {} : { [k]: v } as { [P in K]?: V })
  const actions = (list: Action[] | undefined) => list?.map(a => compileAction(a, env, project))
  const head = { uid: n.uid, type: n.type, ...opt('when', expr(n.when)) }
  const tail = (o: { tags?: string[] }) => opt('tags', o.tags)
  // a Call's or Jump's args: evaluated in ascending name order (their declarations, roles and params, are maps)
  const args = (m: Record<string, string> | undefined): PackArg[] | undefined =>
    m ? Object.keys(m).sort(byCodePoint).map(name => ({ name, value: compileExpression(m[name], env) })) : undefined
  switch (n.type) {
    case 'line':
      for (const v of n.variants) table[v.uid] = compileText(v.text, env)
      return {
        ...head, type: 'line', speaker: compileActor(n.speaker, env.scope), ...opt('pick', n.pick),
        variants: n.variants.map(v => ({ uid: v.uid, ...opt('when', expr(v.when)), ...opt('direction', v.direction), ...tail(v) })),
        ...opt('do', actions(n.do)), ...opt('next', n.next), ...tail(n),
      }
    case 'choice':
      return {
        ...head, type: 'choice',
        options: n.options.map((row): PackOption | PackInclude => {
          if ('include' in row) return { include: row.include, ...opt('when', expr(row.when)) }
          table[row.uid] = compileText(row.text, env)
          return {
            uid: row.uid, ...opt('when', expr(row.when)), ...opt('once', row.once), ...opt('if_unavailable', row.if_unavailable),
            ...opt('direction', row.direction), ...opt('do', actions(row.do)), ...opt('next', row.next), ...tail(row),
          }
        }),
        ...opt('do', actions(n.do)), ...opt('otherwise', n.otherwise), ...tail(n),
      }
    case 'do':
      return { ...head, type: 'do', do: actions(n.do) ?? [], ...opt('next', n.next), ...tail(n) }
    case 'select':
      return {
        ...head, type: 'select', ...opt('do', actions(n.do)), ...opt('pick', n.pick),
        cases: n.cases.map(c => ({ ...opt('when', expr(c.when !== undefined && c.when.trim() === '' ? 'false' : c.when)), ...opt('weight', c.weight), ...opt('next', c.next) })), ...tail(n),
      }
    case 'check':
      return {
        ...head, type: 'check', model: n.model, input: compileExpression(n.input, env), difficulty: compileExpression(n.difficulty, env),
        ...opt('retry', n.retry), ...opt('do', actions(n.do)), ...opt('outcomes', n.outcomes ? sortedMap(n.outcomes) : undefined), ...tail(n),
      }
    case 'call':
      return {
        ...head, type: 'call', target: n.target, ...opt('entry', n.entry), ...opt('args', args(n.args)), ...opt('partner', expr(n.partner)),
        ...opt('do', actions(n.do)), ...opt('next', n.next), ...tail(n),
      }
    case 'jump':
      return {
        ...head, type: 'jump', ...opt('do', actions(n.do)), target: n.target, ...opt('entry', n.entry), ...opt('args', args(n.args)),
        ...opt('partner', expr(n.partner)), ...tail(n),
      }
    case 'end':
      return { ...head, type: 'end', ...opt('result', n.result), ...opt('do', actions(n.do)), ...tail(n) }
  }
}

function compileAction(a: Action, env: CompileEnv, project: Project): PackAction {
  if (a.set !== undefined) return compileAssignment(a.set, a.op ?? '=', a.to ?? '', env)
  const cmd = a.cmd ?? ''
  // a deferred blocking command keeps wait: it is awaited when the dialogue reaches its End (§10.2)
  const blocking = project.schema.commands.get(cmd)?.decl.blocking === true && a.wait !== false
  // in the command's declaration order (the validator has checked every declared arg is given, and no other)
  const given = a.args ?? {}
  const declared = project.schema.commands.get(cmd)?.decl.args ?? []
  const args: PackArg[] = declared.filter(d => Object.hasOwn(given, d.name)).map(d => ({ name: d.name, value: compileExpression(given[d.name], env) }))
  return { cmd, ...(args.length ? { args } : {}), ...(blocking ? { wait: true as const } : {}), ...(a.at ? { at: a.at } : {}) }
}

const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** A user-keyed map with its keys in ascending code-point order: the one order every pack map is written in. */
function sortedMap<T>(m: Readonly<Record<string, T>>): Record<string, T> {
  const out: Record<string, T> = {}
  for (const k of Object.keys(m).sort(byCodePoint)) out[k] = m[k]
  return out
}

/** Copy a value through its field description, in canonical order, without docs, notes or empty optional collections. */
function compact(v: JsonValue, f: Field | null): JsonValue {
  if (Array.isArray(v)) return v.map(el => compact(el, f?.k === 'array' ? f.of : null))
  if (!isJsonObject(v)) return v
  const members = f?.k === 'shape' ? SHAPES[f.shape] : null
  const out: { [k: string]: JsonValue } = {}
  if (!members) {
    for (const k of Object.keys(v).sort(byCodePoint)) if (v[k] !== undefined) out[k] = compact(v[k], f?.k === 'map' ? f.of : null)
    return out
  }
  for (const m of members) {
    const el = v[m.name]
    if (el === undefined || m.name === 'note' || m.name === 'doc' || (!m.required && isEmptyCollection(el))) continue
    out[m.name] = compact(el, m.field)
  }
  return out
}
