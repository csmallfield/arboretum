/*
 * bdf4/indexes.ts — the indexes built on load (§4: nothing derived is stored).
 *
 *   conversationByAddress / conversationByUid
 *   nodeByUid / lineByUid / scenarioByUid     every identity in the project
 *   duplicates                                uids used more than once
 *   callers                                   address → calls, jumps, includes of it
 *   uses                                      variables, per-actor variables,
 *                                             functions, commands, speakers → where used
 *   dispatch                                  tag → candidates, best first
 *
 * Uses are found by walking sites.ts and resolving names in the same scopes
 * the validator uses, so "find every use of X" agrees with what the
 * validator checks. Speaker uses are indexed by cast id (lines spoken by a
 * role are not attributed to any one actor).
 */

import { parseExpr, walkExpr, type Expr } from './expr'
import { conversationScopes, dispatchActorType, type LoadedConversation, type Project } from './model'
import { resolveName, type Resolution, type Scope } from './scope'
import { conversationRefsOf, linesOf, nodePath, sitesOf } from './sites'
import { at } from './diagnostics'
import { forEachTextExpr, parseText } from './text'
import type { Node, Option, Scenario, Variant } from './types'

export interface Reference {
  /** conversation address */
  conversation: string
  file: string
  /** uid of the node concerned */
  uid?: string
  path: string
}

export interface DispatchCandidate {
  conversation: LoadedConversation
  /** cast id, cast type, or absent (any actor) */
  actor?: string
  specificity: 'cast' | 'type' | 'any'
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
    actorVariables: Map<string, Reference[]>
    functions: Map<string, Reference[]>
    commands: Map<string, Reference[]>
    speakers: Map<string, Reference[]>
  }
  /** tag → candidates sorted by priority, then specificity, then address */
  dispatch: Map<string, DispatchCandidate[]>
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const list = m.get(k)
  if (list) list.push(v)
  else m.set(k, [v])
}

const SPECIFICITY_RANK = { cast: 2, type: 1, any: 0 } as const

export function buildIndex(project: Omit<Project, 'index'>): ProjectIndex {
  const index: ProjectIndex = {
    conversationByAddress: new Map(), conversationByUid: new Map(),
    nodeByUid: new Map(), lineByUid: new Map(), scenarioByUid: new Map(),
    duplicates: [], callers: new Map(),
    uses: { variables: new Map(), actorVariables: new Map(), functions: new Map(), commands: new Map(), speakers: new Map() },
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
    const noteName = (name: string, scope: Scope, where: Reference) => recordResolution(index, resolveName(name, scope), where)
    for (const site of sitesOf(conv.file)) {
      const scope = site.node ? scopes.node(site.node) : scopes.dispatch
      const where = ref(site.path, site.node)
      const noteExpr = (expr: Expr) => walkExpr(expr, e => {
        if (e.k === 'name') noteName(e.name, scope, where)
        if (e.k === 'call') push(index.uses.functions, e.callee, where)
      })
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
          const id = site.name === 'pc' ? project.cast.player : site.name
          if (id && project.cast.entries.has(id)) push(index.uses.speakers, id, where)
          break
        }
      }
    }

    const d = conv.file.dispatch
    if (d) {
      const specificity = d.actor === undefined ? 'any' : project.cast.entries.has(d.actor) ? 'cast' : dispatchActorType(project, d.actor) ? 'type' : 'any'
      const cand: DispatchCandidate = { conversation: conv, actor: d.actor, specificity, tags: d.tags, when: d.when, priority: d.priority ?? 0 }
      for (const tag of d.tags) push(index.dispatch, tag, cand)
    }
  }
  for (const list of index.dispatch.values()) {
    list.sort((a, b) => b.priority - a.priority
      || SPECIFICITY_RANK[b.specificity] - SPECIFICITY_RANK[a.specificity]
      || (a.conversation.address < b.conversation.address ? -1 : a.conversation.address > b.conversation.address ? 1 : 0))
  }
  return index
}

function recordResolution(index: ProjectIndex, r: Resolution, where: Reference): void {
  if (r.k === 'variable') push(index.uses.variables, r.name, where)
  else if (r.k === 'actor_variable') push(index.uses.actorVariables, `${r.castType}.${r.variable}`, where)
}
