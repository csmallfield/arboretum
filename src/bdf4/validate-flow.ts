/*
 * bdf4/validate-flow.ts — routing and flow checks for one conversation.
 *
 * All routing is read through routing.ts. Checks:
 *
 *   ref.unknown_node            a route points at no node of this file
 *   flow.missing_next           a required route is absent (endings are explicit)
 *   flow.gate_without_default   a when on a node with nowhere to go when skipped
 *   flow.soft_lock              a Choice with no otherwise and no always-open option
 *                               (waived for the Choice at a topic's start entry)
 *   flow.no_default_case        a first-pick Select with no case lacking a when
 *   flow.weight_ignored         a weight on a case of a non-random Select
 *   flow.empty_do               a Do node with no actions
 *   flow.choice_in_bark         a Choice inside a bark
 *   flow.unreachable            a node no entry leads to
 *   flow.contentless_cycle      a cycle through no Line, Choice or Call
 *
 * Reachability and cycles are skipped for a structurally broken file: a
 * dropped node would make everything behind it look unreachable.
 */

import { at, diag, type Diagnostic } from './diagnostics'
import type { LoadedConversation } from './model'
import { CONTENT_NODE_TYPES, defaultRoute, routesOf } from './routing'
import { nodePath } from './sites'
import { isOption } from './shapes'
import type { Node } from './types'

export function validateFlow(conv: LoadedConversation): Diagnostic[] {
  const out: Diagnostic[] = []
  const file = conv.path
  const c = conv.file
  const byUid = new Map<string, number>()
  c.nodes.forEach((n, i) => byUid.set(n.uid, i))
  const emit = (code: Diagnostic['code'], message: string, path: string, uid: string) => out.push(diag(code, message, { file, path, uid }))
  const edges = new Map<string, string[]>()

  for (const [ni, node] of c.nodes.entries()) {
    const np = nodePath(ni)
    const targets: string[] = []
    for (const r of routesOf(node, np)) {
      if (r.target === undefined) {
        if (r.required) emit('flow.missing_next', missingMessage(node, r.kind), r.path, node.uid)
        continue
      }
      if (byUid.has(r.target)) targets.push(r.target)
      else if (!conv.droppedUids.has(r.target)) emit('ref.unknown_node', `${r.target} is not a node of this conversation`, r.path, node.uid)
    }
    edges.set(node.uid, targets)

    if (node.when !== undefined) {
      const d = defaultRoute(node, np)
      if (!d || (d.target === undefined && !d.required)) {
        const need = node.type === 'choice' ? 'a Choice with a when needs an otherwise to continue through when skipped'
          : node.type === 'select' ? 'a Select with a when needs a case without a when to continue through when skipped'
            : `a ${node.type} node has no output to continue through when skipped, so it cannot have a when`
        emit('flow.gate_without_default', need, at(np, 'when'), node.uid)
      }
    }
    if (node.type === 'choice') {
      const open = node.options.some(o => isOption(o) && o.when === undefined && !o.once)
      // a topic's start Choice may run out of options: the topic then returns (§5.3)
      const topicMenu = c.kind === 'topic' && node.uid === c.entries.start
      if (node.otherwise === undefined && !open && !topicMenu) emit('flow.soft_lock', 'no otherwise and no option without a when or once: the menu can end up empty', np, node.uid)
      if (c.kind === 'bark') emit('flow.choice_in_bark', 'a bark cannot present a Choice', np, node.uid)
    }
    if (node.type === 'do' && node.do.length === 0) emit('flow.empty_do', 'this Do runs no actions', at(np, 'do'), node.uid)
    if (node.type === 'select') {
      const pick = node.pick ?? 'first'
      if (pick === 'first' && node.cases.every(cs => cs.when !== undefined)) emit('flow.no_default_case', 'no case without a when: if none passes the Select has nowhere to go', np, node.uid)
      node.cases.forEach((cs, i) => {
        if (cs.weight !== undefined && pick !== 'random') emit('flow.weight_ignored', `weight only applies when pick is random (pick is ${pick})`, at(at(at(np, 'cases'), i), 'weight'), node.uid)
      })
    }
  }

  if (!conv.structurallyClean) return out

  // reachability from every entry
  const reached = new Set<string>()
  const stack = Object.values(c.entries).filter(u => byUid.has(u))
  while (stack.length) {
    const u = stack.pop()!
    if (reached.has(u)) continue
    reached.add(u)
    stack.push(...(edges.get(u) ?? []))
  }
  for (const [ni, node] of c.nodes.entries()) {
    if (!reached.has(node.uid)) emit('flow.unreachable', 'no entry leads to this node', nodePath(ni), node.uid)
  }

  // cycles among nodes that present no content
  const silent = (u: string) => !CONTENT_NODE_TYPES.has(c.nodes[byUid.get(u)!].type)
  for (const scc of stronglyConnected(c.nodes.map(n => n.uid).filter(silent), u => (edges.get(u) ?? []).filter(silent))) {
    const loops = scc.length > 1 || (edges.get(scc[0]) ?? []).includes(scc[0])
    if (!loops) continue
    const first = scc.map(u => byUid.get(u)!).sort((a, b) => a - b)[0]
    emit('flow.contentless_cycle', `these nodes loop without a Line, Choice or Call: ${scc.join(', ')}`, nodePath(first), c.nodes[first].uid)
  }
  return out
}

function missingMessage(node: Node, kind: string): string {
  if (kind === 'option') return 'this option has no next'
  if (kind === 'case') return 'this case has no next'
  return `a ${node.type} needs a next; end the conversation with an End node`
}

/** Tarjan's strongly connected components. */
export function stronglyConnected(nodes: string[], succ: (u: string) => string[]): string[][] {
  let counter = 0
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const onStack = new Set<string>()
  const stack: string[] = []
  const out: string[][] = []
  const visit = (v: string) => {
    index.set(v, counter); low.set(v, counter); counter++
    stack.push(v); onStack.add(v)
    for (const w of succ(v)) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)) }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!))
    }
    if (low.get(v) === index.get(v)) {
      const comp: string[] = []
      for (;;) { const w = stack.pop()!; onStack.delete(w); comp.push(w); if (w === v) break }
      out.push(comp)
    }
  }
  for (const v of nodes) if (!index.has(v)) visit(v)
  return out
}
