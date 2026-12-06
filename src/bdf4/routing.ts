/*
 * bdf4/routing.ts — where each node type can go next, described once.
 *
 * Reference checks (does the target exist?), the missing-routing check,
 * reachability, the content-free cycle check and the runtime all read a
 * node's outputs from routesOf() and its skip output from defaultRoute().
 * Both take any node with the routing members (RoutableNode), so source
 * nodes and compiled pack nodes share them. No other module looks at
 * next / otherwise / cases / outcomes / #jump targets for routing.
 *
 *   line, do, call   next                       (required)
 *   choice           options[i].next (required), otherwise (optional)
 *   select           cases[i].next              (required)
 *   check            outcomes.<name>            (completeness: check.outcomes_mismatch)
 *   jump             #<uid> in the same file    (a conversation target leaves the file)
 *   end              —
 *
 * The default route is where flow continues when the node's `when` is false
 * (§5.1): next for line/do/call, otherwise for a choice, the first case
 * without a when for a select. Check, jump and end have none.
 */

import { at } from './diagnostics'
import type { Node } from './types'

/** The routing members of a node: source nodes (types.ts) and pack nodes (pack.ts) both fit. */
export type RoutableNode =
  | { type: 'line' | 'do' | 'call'; next?: string }
  | { type: 'choice'; options: readonly ({ uid: string; next?: string } | { include: string })[]; otherwise?: string }
  | { type: 'select'; cases: readonly { when?: unknown; next?: string }[] }
  | { type: 'check'; outcomes?: Record<string, string> }
  | { type: 'jump'; target: string }
  | { type: 'end' }

export interface Route {
  kind: 'next' | 'otherwise' | 'option' | 'case' | 'outcome' | 'jump'
  /** the target node uid, or undefined when the member is absent */
  target: string | undefined
  /** JSON path of the routing member */
  path: string
  /** absent target is flow.missing_next */
  required: boolean
}

/** Node types whose visit presents content; a cycle must pass through one (Call runs another conversation). */
export const CONTENT_NODE_TYPES: ReadonlySet<Node['type']> = new Set(['line', 'choice', 'call'])

export function routesOf(node: RoutableNode, nodePath: string): Route[] {
  const r = (kind: Route['kind'], target: string | undefined, path: string, required: boolean): Route => ({ kind, target, path, required })
  switch (node.type) {
    case 'line': case 'do': case 'call':
      return [r('next', node.next, at(nodePath, 'next'), true)]
    case 'choice': {
      const out: Route[] = []
      node.options.forEach((o, i) => { if (!('include' in o)) out.push(r('option', o.next, at(at(at(nodePath, 'options'), i), 'next'), true)) })
      out.push(r('otherwise', node.otherwise, at(nodePath, 'otherwise'), false))
      return out
    }
    case 'select':
      return node.cases.map((c, i) => r('case', c.next, at(at(at(nodePath, 'cases'), i), 'next'), true))
    case 'check':
      return Object.entries(node.outcomes ?? {}).map(([name, target]) => r('outcome', target, at(at(nodePath, 'outcomes'), name), true))
    case 'jump':
      return isLocalJump(node.target) ? [r('jump', node.target.slice(1), at(nodePath, 'target'), true)] : []
    case 'end':
      return []
  }
}

export function defaultRoute(node: RoutableNode, nodePath: string): Route | undefined {
  switch (node.type) {
    case 'line': case 'do': case 'call': case 'choice':
      return routesOf(node, nodePath).find(x => x.kind === 'next' || x.kind === 'otherwise')
    case 'select': {
      const i = node.cases.findIndex(c => c.when === undefined)
      return i < 0 ? undefined : routesOf(node, nodePath)[i]
    }
    default:
      return undefined
  }
}

/** A jump target written #<uid> stays inside the file. */
export function isLocalJump(target: string): boolean {
  return target.startsWith('#')
}
