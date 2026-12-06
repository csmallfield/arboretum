/*
 * bdf4/indexes.ts — the indexes built on load (§4: nothing derived is stored).
 *
 *   conversationByAddress / conversationByUid
 *   nodeByUid / lineByUid / scenarioByUid     every identity in the project
 *   rowByUid                                  Select cases and include rows (k_),
 *                                             layout backdrops and notes (b_)
 *   duplicates                                uids used more than once
 *   callers                                   address → calls, jumps, includes of it
 *   uses                                      variables, per-entity variables,
 *                                             functions, rules, entities, commands,
 *                                             speakers, enum members, entity fields,
 *                                             tags, check models → where used (in
 *                                             conversations and in rules)
 *   ruleUses                                  rule → the variables, per-entity variables,
 *                                             functions, entities and other rules its
 *                                             expression uses
 *   uidRefs                                   node or line uid → where seen()/count() and
 *                                             scenarios (seen keys, start) name it
 *   dispatch                                  tag → candidates, best first
 *
 * Every per-conversation part (identities, callers, uses, uid references, the
 * dispatch candidate) is computed by one function from that conversation
 * alone, so reindexConversation() can swap one conversation's contribution
 * for its new one after an edit without rebuilding the rest (the editor's
 * incremental refresh, workspace.ts). List order inside a map entry is the
 * order found; after an incremental update a conversation's entries come
 * last, so readers that show lists sort them.
 *
 * Each conversation's and rule's contribution is remembered (by index), so it
 * is withdrawn by exactly the keys it added even when a declaration changed
 * how its names resolve; buildIndex() and the reindexing functions can record
 * which declarations each part read (deps.ts) for the workspace.
 *
 * Uses are found by walking sites.ts (and each rule's expression) and
 * resolving names in the same scopes the validator uses, so "find every use
 * of X" agrees with what the validator checks. Speaker uses are indexed by
 * entity id (lines spoken by a role are not attributed to any one entity);
 * entity uses likewise count only entities named by id (or `pc`), never a
 * role, `partner` or a param. A call is a rule use when a rule has that
 * name, else a function use.
 */

import { parseExpr, walkExpr, type Expr } from './expr'
import { conversationScopes, dispatchActorType, ruleScope, type LoadedConversation, type Project } from './model'
import { resolveName, type Resolution, type Scope } from './scope'
import { conversationRefsOf, linesOf, nodePath, sitesOf, tagListsOf } from './sites'
import { trackDeps, untrackedEntries } from './deps'
import { at } from './diagnostics'
import { forEachTextExpr, parseText } from './text'
import type { Node, Option, Scenario, Variant } from './types'

export interface Reference {
  /** the conversation's address, for a reference inside a conversation */
  conversation?: string
  /** the rule's name, for a reference inside a rule's expression */
  rule?: string
  file: string
  /** uid of the node concerned */
  uid?: string
  path: string
}

export interface DispatchCandidate {
  conversation: LoadedConversation
  /** entity id, entity type, or absent (any entity) */
  entity?: string
  specificity: 'entity' | 'type' | 'any'
  tags: string[]
  when?: string
  priority: number
}

export interface UidHome { conversation: LoadedConversation; path: string }

export interface ProjectIndex {
  conversationByAddress: Map<string, LoadedConversation>
  conversationByUid: Map<string, LoadedConversation>
  nodeByUid: Map<string, UidHome & { node: Node }>
  lineByUid: Map<string, UidHome & { node: Node; line: Variant | Option }>
  scenarioByUid: Map<string, UidHome & { scenario: Scenario }>
  /** rows (Select cases, include rows: k_) and board items (layout backdrops, notes: b_) */
  rowByUid: Map<string, UidHome>
  /** a uid seen again after its first home */
  duplicates: { uid: string; first: Reference; again: Reference }[]
  callers: Map<string, (Reference & { kind: 'call' | 'jump' | 'include' })[]>
  /** node or line uid → the seen()/count() calls (in conversations and rules) and scenario seen keys and starts naming it */
  uidRefs: Map<string, Reference[]>
  uses: {
    variables: Map<string, Reference[]>
    /** keyed <CastType>.<variable>, e.g. Character.rep */
    entityVariables: Map<string, Reference[]>
    functions: Map<string, Reference[]>
    /** calls of a rule, from conversations and from other rules */
    rules: Map<string, Reference[]>
    /** entities named by id (or pc) in an expression or text */
    entities: Map<string, Reference[]>
    commands: Map<string, Reference[]>
    speakers: Map<string, Reference[]>
    /** keyed <Enum>.<member>: members named in expressions (not a select's keys, not literals) */
    enumMembers: Map<string, Reference[]>
    /** keyed <EntityType>.<field> */
    entityFields: Map<string, Reference[]>
    /** tags in tag lists: `dispatch:<tag>` for a dispatch block's bare tags, else <namespace>:<tag> */
    tags: Map<string, Reference[]>
    /** check models named by Check nodes */
    checkModels: Map<string, Reference[]>
  }
  /** what each rule's expression uses, every list sorted and without repeats */
  ruleUses: Map<string, RuleUses>
  /** tag → candidates sorted by priority, then specificity, then address */
  dispatch: Map<string, DispatchCandidate[]>
}

export interface RuleUses {
  variables: string[]
  /** keyed <EntityType>.<variable> */
  entityVariables: string[]
  functions: string[]
  entities: string[]
  rules: string[]
}

/** Where buildIndex() and the reindexing functions record the declarations each part read (deps.ts). */
export interface IndexDeps {
  /** conversation address → declaration keys its index part read */
  conversations: Map<string, Set<string>>
  /** rule name → declaration keys its expression's part read */
  rules: Map<string, Set<string>>
}

/** What each conversation and rule added to an index's reference maps, so it can be withdrawn by exactly those keys. */
interface Applied { conversations: Map<string, Contribution[]>; rules: Map<string, Contribution[]> }
const APPLIED = new WeakMap<ProjectIndex, Applied>()

function applied(index: ProjectIndex): Applied {
  let a = APPLIED.get(index)
  if (!a) APPLIED.set(index, (a = { conversations: new Map(), rules: new Map() }))
  return a
}

/** Run f, recording its declaration reads into deps[key] (replacing what was recorded) when deps are given. */
function tracked<T>(deps: Map<string, Set<string>> | undefined, key: string, f: () => T): T {
  if (!deps) return f()
  const into = new Set<string>()
  deps.set(key, into)
  return trackDeps(into, f)
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const list = m.get(k)
  if (list) list.push(v)
  else m.set(k, [v])
}

const SPECIFICITY_RANK = { entity: 2, type: 1, any: 0 } as const

export function buildIndex(project: Omit<Project, 'index'>, deps?: IndexDeps): ProjectIndex {
  const index: ProjectIndex = {
    conversationByAddress: new Map(), conversationByUid: new Map(),
    nodeByUid: new Map(), lineByUid: new Map(), scenarioByUid: new Map(), rowByUid: new Map(),
    duplicates: [], callers: new Map(), uidRefs: new Map(),
    uses: {
      variables: new Map(), entityVariables: new Map(), functions: new Map(), rules: new Map(), entities: new Map(), commands: new Map(), speakers: new Map(),
      enumMembers: new Map(), entityFields: new Map(), tags: new Map(), checkModels: new Map(),
    },
    ruleUses: new Map(),
    dispatch: new Map(),
  }
  const homes = new Map<string, Reference>()
  const claim = (uid: string, ref: Reference): boolean => {
    const first = homes.get(uid)
    if (first) { index.duplicates.push({ uid, first, again: ref }); return false }
    homes.set(uid, ref)
    return true
  }

  // identities
  for (const conv of project.conversations) {
    const file = conv.file
    index.conversationByAddress.set(conv.address, conv)
    if (claim(file.uid, { conversation: conv.address, file: conv.path, uid: file.uid, path: 'uid' })) index.conversationByUid.set(file.uid, conv)
    file.nodes.forEach((node, i) => {
      const path = nodePath(i)
      if (claim(node.uid, { conversation: conv.address, file: conv.path, uid: node.uid, path: at(path, 'uid') })) index.nodeByUid.set(node.uid, { conversation: conv, path, node })
    })
    for (const { line, node, path } of linesOf(file)) {
      if (claim(line.uid, { conversation: conv.address, file: conv.path, uid: line.uid, path: at(path, 'uid') })) index.lineByUid.set(line.uid, { conversation: conv, path, node, line })
    }
    conv.layout?.scenarios?.forEach((scenario, i) => {
      const path = at('scenarios', i)
      if (claim(scenario.uid, { conversation: conv.address, file: conv.layoutPath!, uid: scenario.uid, path: at(path, 'uid') })) index.scenarioByUid.set(scenario.uid, { conversation: conv, path, scenario })
    })
    for (const r of rowsOf(conv)) {
      if (claim(r.uid, { conversation: conv.address, file: r.file, uid: r.uid, path: at(r.path, 'uid') })) index.rowByUid.set(r.uid, { conversation: conv, path: r.path })
    }
  }

  // references and uses (needs the identities above for scopes)
  const withIndex = { ...project, index }
  const done = applied(index)
  for (const conv of project.conversations) {
    const part = tracked(deps?.conversations, conv.address, () => conversationPart(withIndex, conv, conv))
    applyRefs(index, part.refs)
    done.conversations.set(conv.address, part.refs)
    if (part.dispatch) for (const tag of part.dispatch.tags) push(index.dispatch, tag, part.dispatch)
  }
  indexRules(withIndex, deps)
  for (const list of index.dispatch.values()) sortCandidates(list)
  return index
}

/** Rules: their expressions' uses, in the rule scope, and what each one uses (ruleUses). */
function indexRules(project: Project, deps?: IndexDeps): void {
  const { index } = project
  const done = applied(index)
  for (const [name, d] of untrackedEntries(project.schema.rules)) {
    const where: Reference = { rule: name, file: d.file, path: at(d.path, 'expr') }
    const found = { variables: new Set<string>(), entityVariables: new Set<string>(), functions: new Set<string>(), entities: new Set<string>(), rules: new Set<string>() }
    const refs: Contribution[] = []
    tracked(deps?.rules, name, () => {
      const p = parseExpr(d.decl.expr)
      if (p.ok) noteExprUses(project, p.expr, ruleScope(project, d.decl), where, refs)
    })
    applyRefs(index, refs)
    done.rules.set(name, refs)
    for (const c of refs) if (c.map in found) found[c.map as keyof RuleUses].add(c.key)
    const sorted = (keys: Set<string>) => [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    index.ruleUses.set(name, {
      variables: sorted(found.variables), entityVariables: sorted(found.entityVariables), functions: sorted(found.functions),
      entities: sorted(found.entities), rules: sorted(found.rules),
    })
  }
}

/**
 * Withdraw every rule's contribution and index the rules again (after a declaration edit: a rule's
 * expression, or what its names resolve to, may have changed). Cheap: rules are few and short.
 */
export function reindexRules(project: Project, deps?: IndexDeps): void {
  const { index } = project
  const done = applied(index)
  for (const [name, refs] of done.rules) unapplyRefs(index, refs, r => r.rule !== name)
  done.rules.clear()
  index.ruleUses.clear()
  deps?.rules.clear()
  indexRules(project, deps)
}

function sortCandidates(list: DispatchCandidate[]): void {
  list.sort((a, b) => b.priority - a.priority
    || SPECIFICITY_RANK[b.specificity] - SPECIFICITY_RANK[a.specificity]
    || (a.conversation.address < b.conversation.address ? -1 : a.conversation.address > b.conversation.address ? 1 : 0))
}

/** One entry a conversation (or a rule) adds to a reference map of the index. */
interface Contribution {
  map: 'callers' | 'uidRefs' | keyof ProjectIndex['uses']
  key: string
  ref: Reference & { kind?: 'call' | 'jump' | 'include' }
}

function applyRefs(index: ProjectIndex, refs: readonly Contribution[]): void {
  for (const c of refs) {
    if (c.map === 'callers') push(index.callers, c.key, c.ref as Reference & { kind: 'call' | 'jump' | 'include' })
    else if (c.map === 'uidRefs') push(index.uidRefs, c.key, c.ref)
    else push(index.uses[c.map], c.key, c.ref)
  }
}

/**
 * Withdraw a part's references. When `refs` are the very objects applyRefs added (remembered per part),
 * they sit in one contiguous run of each list (a part is applied in one go), found by identity and cut
 * out — a pointer scan and a copy, cheap even for the lists of names used everywhere (pc). Otherwise
 * (a part recomputed) every reference failing `keep` is dropped.
 */
function unapplyRefs(index: ProjectIndex, refs: readonly Contribution[], keep: (r: Reference) => boolean): void {
  const groups = new Map<string, Contribution[]>()
  for (const c of refs) {
    const id = `${c.map}\u0000${c.key}`
    const g = groups.get(id)
    if (g) g.push(c)
    else groups.set(id, [c])
  }
  for (const g of groups.values()) {
    const { map, key } = g[0]
    const m: Map<string, Reference[]> = map === 'callers' ? index.callers : map === 'uidRefs' ? index.uidRefs : index.uses[map]
    const list = m.get(key)
    if (!list) continue
    const i = list.indexOf(g[0].ref)
    let kept: Reference[]
    if (i >= 0 && g.every((c, j) => list[i + j] === c.ref)) kept = list.slice(0, i).concat(list.slice(i + g.length))
    else kept = list.filter(keep)
    if (kept.length) m.set(key, kept)
    else m.delete(key)
  }
}

/** What one conversation (its file and layout as given) contributes to the reference maps and dispatch. */
interface ConversationPart { refs: Contribution[]; dispatch?: DispatchCandidate }

type ConversationView = Pick<LoadedConversation, 'address' | 'path' | 'file' | 'layout' | 'layoutPath'>

function conversationPart(project: Omit<Project, 'index'> & { index: ProjectIndex }, view: ConversationView, owner?: LoadedConversation): ConversationPart {
  const { file } = view
  const refs: Contribution[] = []
  const ref = (path: string, node?: Node): Reference => ({ conversation: view.address, file: view.path, uid: node?.uid, path })
  for (const r of conversationRefsOf(file)) refs.push({ map: 'callers', key: r.target, ref: { ...ref(r.path, r.node), kind: r.kind } })

  const scopes = conversationScopes(project, file)
  for (const site of sitesOf(file)) {
    const scope = site.node ? scopes.node(site.node) : scopes.dispatch
    const where = ref(site.path, site.node)
    switch (site.k) {
      case 'expr': {
        const p = parseExpr(site.src)
        if (p.ok) noteExprUses(project, p.expr, scope, where, refs)
        break
      }
      case 'text':
        forEachTextExpr(parseText(site.src).parts, part => noteExprUses(project, part.expr, scope, where, refs))
        break
      case 'set_target':
        recordResolution(project, resolveName(site.name, scope), (map, key) => refs.push({ map, key, ref: where }))
        break
      case 'command':
        refs.push({ map: 'commands', key: site.name, ref: where })
        break
      case 'speaker': {
        const id = site.name === 'pc' ? project.entities.player : site.name
        if (id && project.entities.entries.has(id)) refs.push({ map: 'speakers', key: id, ref: where })
        break
      }
    }
  }
  for (const list of tagListsOf(file)) {
    list.tags.forEach((t, i) => refs.push({ map: 'tags', key: list.dispatch ? `dispatch:${t}` : t, ref: { ...ref(at(list.path, i)), uid: list.uid } }))
  }
  file.nodes.forEach((n, i) => { if (n.type === 'check') refs.push({ map: 'checkModels', key: n.model, ref: ref(at(nodePath(i), 'model'), n) }) })
  view.layout?.scenarios?.forEach((s, i) => {
    const where: Reference = { conversation: view.address, file: view.layoutPath!, uid: s.uid, path: at('scenarios', i) }
    if (s.start !== undefined) refs.push({ map: 'uidRefs', key: s.start, ref: { ...where, path: at(where.path, 'start') } })
    s.seen?.forEach((key, j) => {
      const at_ = key.indexOf('@')
      refs.push({ map: 'uidRefs', key: at_ < 0 ? key : key.slice(0, at_), ref: { ...where, path: at(at(where.path, 'seen'), j) } })
    })
  })

  const d = file.dispatch
  let dispatch: DispatchCandidate | undefined
  if (d && owner) {
    const specificity = d.entity === undefined ? 'any' : project.entities.entries.has(d.entity) ? 'entity' : dispatchActorType(project, d.entity) ? 'type' : 'any'
    dispatch = { conversation: owner, entity: d.entity, specificity, tags: d.tags, when: d.when, priority: d.priority ?? 0 }
  }
  return { refs, dispatch }
}

/** Every uid a conversation (with its layout) claims: the conversation, its nodes, lines, rows, scenarios and board items. */
function claimedUids(view: ConversationView): string[] {
  const out = [view.file.uid, ...view.file.nodes.map(n => n.uid)]
  for (const { line } of linesOf(view.file)) out.push(line.uid)
  for (const s of view.layout?.scenarios ?? []) out.push(s.uid)
  for (const r of rowsOf(view)) out.push(r.uid)
  return out
}

/** Select cases and include rows (k_) of a conversation, and its layout's backdrops and notes (b_), with their file and path. */
function* rowsOf(view: ConversationView): Generator<{ uid: string; file: string; path: string }> {
  for (const [ni, node] of view.file.nodes.entries()) {
    if (node.type === 'select') for (const [ci, c] of node.cases.entries()) yield { uid: c.uid, file: view.path, path: at(at(nodePath(ni), 'cases'), ci) }
    if (node.type === 'choice') {
      for (const [oi, o] of node.options.entries()) if ('include' in o) yield { uid: o.uid, file: view.path, path: at(at(nodePath(ni), 'options'), oi) }
    }
  }
  if (!view.layoutPath) return
  for (const [i, b] of (view.layout?.backdrops ?? []).entries()) yield { uid: b.uid, file: view.layoutPath, path: at('backdrops', i) }
  for (const [i, n] of (view.layout?.notes ?? []).entries()) yield { uid: n.uid, file: view.layoutPath, path: at('notes', i) }
}

/**
 * Swap one conversation's contribution to the index for its current one, after its file or its
 * layout changed (the LoadedConversation is the same object, updated in place; `before` is what it
 * held). Returns false — leaving the index unusable, so the caller rebuilds it with buildIndex() —
 * when the edit touches a duplicate uid, which only a full build reports correctly.
 */
export function reindexConversation(project: Project, conv: LoadedConversation, before: ConversationView, deps?: IndexDeps): boolean {
  const { index } = project
  if (index.duplicates.some(d => d.first.conversation === conv.address || d.again.conversation === conv.address)) return false

  // identities
  const mine = (h: { conversation: LoadedConversation } | undefined) => h?.conversation === conv
  for (const uid of claimedUids(before)) {
    if (mine(index.nodeByUid.get(uid))) index.nodeByUid.delete(uid)
    if (mine(index.lineByUid.get(uid))) index.lineByUid.delete(uid)
    if (mine(index.scenarioByUid.get(uid))) index.scenarioByUid.delete(uid)
    if (mine(index.rowByUid.get(uid))) index.rowByUid.delete(uid)
    if (index.conversationByUid.get(uid) === conv) index.conversationByUid.delete(uid)
  }
  const taken = (uid: string) => index.nodeByUid.has(uid) || index.lineByUid.has(uid) || index.scenarioByUid.has(uid) || index.rowByUid.has(uid) || index.conversationByUid.has(uid)
  const now = claimedUids(conv)
  if (new Set(now).size !== now.length || now.some(taken)) return false
  index.conversationByUid.set(conv.file.uid, conv)
  conv.file.nodes.forEach((node, i) => index.nodeByUid.set(node.uid, { conversation: conv, path: nodePath(i), node }))
  for (const { line, node, path } of linesOf(conv.file)) index.lineByUid.set(line.uid, { conversation: conv, path, node, line })
  conv.layout?.scenarios?.forEach((scenario, i) => index.scenarioByUid.set(scenario.uid, { conversation: conv, path: at('scenarios', i), scenario }))
  for (const r of rowsOf(conv)) index.rowByUid.set(r.uid, { conversation: conv, path: r.path })

  // references and dispatch: withdraw what was added (as remembered), add the new part
  const done = applied(index)
  const old = done.conversations.get(conv.address) ?? conversationPart(project, before).refs
  unapplyRefs(index, old, r => r.conversation !== conv.address)
  const part = tracked(deps?.conversations, conv.address, () => conversationPart(project, conv, conv))
  applyRefs(index, part.refs)
  done.conversations.set(conv.address, part.refs)
  for (const tag of before.file.dispatch?.tags ?? []) {
    const list = index.dispatch.get(tag)?.filter(c => c.conversation !== conv)
    if (list?.length) index.dispatch.set(tag, list)
    else index.dispatch.delete(tag)
  }
  if (part.dispatch) {
    for (const tag of part.dispatch.tags) push(index.dispatch, tag, part.dispatch)
    for (const tag of part.dispatch.tags) sortCandidates(index.dispatch.get(tag)!)
  }
  return true
}

/**
 * A conversation's references again, its file unchanged (a declaration changed how its names may
 * resolve): the part is recomputed and swapped only when it differs from what was added — usually it
 * does not (a variable's default or type changes no resolution), and withdrawing from the long lists
 * of popular names is what costs. Its dispatch candidate is replaced (its specificity reads entities).
 */
export function refreshConversationRefs(project: Project, conv: LoadedConversation, deps?: IndexDeps): void {
  const { index } = project
  const done = applied(index)
  const part = tracked(deps?.conversations, conv.address, () => conversationPart(project, conv, conv))
  const old = done.conversations.get(conv.address)
  const same = old !== undefined && old.length === part.refs.length && old.every((c, i) => c.map === part.refs[i].map && c.key === part.refs[i].key && c.ref.path === part.refs[i].ref.path)
  if (!same) {
    unapplyRefs(index, old ?? [], r => r.conversation !== conv.address)
    applyRefs(index, part.refs)
    done.conversations.set(conv.address, part.refs)
  }
  for (const tag of conv.file.dispatch?.tags ?? []) {
    const list = index.dispatch.get(tag)?.filter(c => c.conversation !== conv)
    if (part.dispatch) list?.push(part.dispatch)
    if (list?.length) { sortCandidates(list); index.dispatch.set(tag, list) }
    else if (part.dispatch) index.dispatch.set(tag, [part.dispatch])
    else index.dispatch.delete(tag)
  }
}

type UseKind = keyof ProjectIndex['uses']

/** Record every name and call in an expression: variables, per-entity variables, entities, functions, rules, and the uid of seen()/count(). */
function noteExprUses(project: Omit<Project, 'index'>, expr: Expr, scope: Scope, where: Reference, out: Contribution[]): void {
  walkExpr(expr, e => {
    if (e.k === 'name') recordResolution(project, resolveName(e.name, scope), (map, key) => out.push({ map, key, ref: where }))
    if (e.k === 'call') {
      if ((e.callee === 'seen' || e.callee === 'count') && e.args.length === 1 && e.args[0].k === 'name') out.push({ map: 'uidRefs', key: e.args[0].name, ref: where })
      else out.push({ map: project.schema.rules.has(e.callee) ? 'rules' : 'functions', key: e.callee, ref: where })
    }
  })
}

function recordResolution(project: Omit<Project, 'index'>, r: Resolution, note: (kind: UseKind, key: string) => void): void {
  if (r.k === 'variable') note('variables', r.name)
  else if (r.k === 'entity_variable') note('entityVariables', `${r.entityType}.${r.variable}`)
  else if (r.k === 'entity_field') note('entityFields', `${r.entityType}.${r.field}`)
  else if (r.k === 'enum_member') note('enumMembers', `${r.enumName}.${r.member}`)
  if (r.k === 'entity' || r.k === 'entity_variable' || r.k === 'entity_field') {
    // only entities named by id (or pc): a role, partner or a param names no particular entity
    const id = r.entity === 'pc' ? project.entities.player : project.entities.entries.has(r.entity) ? r.entity : null
    if (id) note('entities', id)
  }
}
