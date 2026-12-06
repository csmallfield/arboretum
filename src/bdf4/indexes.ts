/*
 * bdf4/indexes.ts — the indexes built on load (§4: nothing derived is stored).
 *
 *   conversationByAddress / conversationByUid
 *   nodeByUid / lineByUid / scenarioByUid     every identity in the project
 *   duplicates                                uids used more than once
 *   callers                                   address → calls, jumps, includes of it
 *   uses                                      variables, per-entity variables,
 *                                             functions, rules, entities, commands,
 *                                             speakers → where used (in conversations
 *                                             and in rules)
 *   ruleUses                                  rule → the variables, per-entity variables,
 *                                             functions, entities and other rules its
 *                                             expression uses
 *   dispatch                                  tag → candidates, best first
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
import { conversationRefsOf, linesOf, nodePath, sitesOf } from './sites'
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
  /** a uid seen again after its first home */
  duplicates: { uid: string; first: Reference; again: Reference }[]
  callers: Map<string, (Reference & { kind: 'call' | 'jump' | 'include' })[]>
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

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const list = m.get(k)
  if (list) list.push(v)
  else m.set(k, [v])
}

const SPECIFICITY_RANK = { entity: 2, type: 1, any: 0 } as const

export function buildIndex(project: Omit<Project, 'index'>): ProjectIndex {
  const index: ProjectIndex = {
    conversationByAddress: new Map(), conversationByUid: new Map(),
    nodeByUid: new Map(), lineByUid: new Map(), scenarioByUid: new Map(),
    duplicates: [], callers: new Map(),
    uses: { variables: new Map(), entityVariables: new Map(), functions: new Map(), rules: new Map(), entities: new Map(), commands: new Map(), speakers: new Map() },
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
  }

  // references and uses (needs the identities above for scopes)
  const withIndex = { ...project, index }
  for (const conv of project.conversations) {
    const ref = (path: string, node?: Node): Reference => ({ conversation: conv.address, file: conv.path, uid: node?.uid, path })
    for (const r of conversationRefsOf(conv.file)) push(index.callers, r.target, { ...ref(r.path, r.node), kind: r.kind })

    const scopes = conversationScopes(withIndex, conv.file)
    const noteName = (name: string, scope: Scope, where: Reference) =>
      recordResolution(project, resolveName(name, scope), (kind, key) => push(index.uses[kind], key, where))
    for (const site of sitesOf(conv.file)) {
      const scope = site.node ? scopes.node(site.node) : scopes.dispatch
      const where = ref(site.path, site.node)
      const noteExpr = (expr: Expr) => noteExprUses(project, index, expr, scope, where)
      switch (site.k) {
        case 'expr': {
          const p = parseExpr(site.src)
          if (p.ok) noteExpr(p.expr)
          break
        }
        case 'text':
          forEachTextExpr(parseText(site.src).parts, part => noteExpr(part.expr))
          break
        case 'set_target':
          noteName(site.name, scope, where)
          break
        case 'command':
          push(index.uses.commands, site.name, where)
          break
        case 'speaker': {
          const id = site.name === 'pc' ? project.entities.player : site.name
          if (id && project.entities.entries.has(id)) push(index.uses.speakers, id, where)
          break
        }
      }
    }

    const d = conv.file.dispatch
    if (d) {
      const specificity = d.entity === undefined ? 'any' : project.entities.entries.has(d.entity) ? 'entity' : dispatchActorType(project, d.entity) ? 'type' : 'any'
      const cand: DispatchCandidate = { conversation: conv, entity: d.entity, specificity, tags: d.tags, when: d.when, priority: d.priority ?? 0 }
      for (const tag of d.tags) push(index.dispatch, tag, cand)
    }
  }
  // rules: their expressions, in the rule scope; what each one uses
  for (const [name, d] of project.schema.rules) {
    const where: Reference = { rule: name, file: d.file, path: at(d.path, 'expr') }
    const found = { variables: new Set<string>(), entityVariables: new Set<string>(), functions: new Set<string>(), entities: new Set<string>(), rules: new Set<string>() }
    const p = parseExpr(d.decl.expr)
    if (p.ok) noteExprUses(project, index, p.expr, ruleScope(withIndex, d.decl), where, (kind, key) => found[kind].add(key))
    const sorted = (keys: Set<string>) => [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    index.ruleUses.set(name, {
      variables: sorted(found.variables), entityVariables: sorted(found.entityVariables), functions: sorted(found.functions),
      entities: sorted(found.entities), rules: sorted(found.rules),
    })
  }

  for (const list of index.dispatch.values()) {
    list.sort((a, b) => b.priority - a.priority
      || SPECIFICITY_RANK[b.specificity] - SPECIFICITY_RANK[a.specificity]
      || (a.conversation.address < b.conversation.address ? -1 : a.conversation.address > b.conversation.address ? 1 : 0))
  }
  return index
}

type UseKind = keyof RuleUses

/** Record every name and call in an expression: variables, per-entity variables, entities, functions, rules. `seen` gets each use too. */
function noteExprUses(project: Omit<Project, 'index'>, index: ProjectIndex, expr: Expr, scope: Scope, where: Reference, seen?: (kind: UseKind, key: string) => void): void {
  const note = (kind: UseKind, key: string) => { push(index.uses[kind], key, where); seen?.(kind, key) }
  walkExpr(expr, e => {
    if (e.k === 'name') recordResolution(project, resolveName(e.name, scope), note)
    if (e.k === 'call') note(project.schema.rules.has(e.callee) ? 'rules' : 'functions', e.callee)
  })
}

function recordResolution(project: Omit<Project, 'index'>, r: Resolution, note: (kind: UseKind, key: string) => void): void {
  if (r.k === 'variable') note('variables', r.name)
  else if (r.k === 'entity_variable') note('entityVariables', `${r.entityType}.${r.variable}`)
  if (r.k === 'entity' || r.k === 'entity_variable' || r.k === 'entity_field') {
    // only entities named by id (or pc): a role, partner or a param names no particular entity
    const id = r.entity === 'pc' ? project.entities.player : project.entities.entries.has(r.entity) ? r.entity : null
    if (id) note('entities', id)
  }
}
