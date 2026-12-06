/*
 * bdf4/ports.ts — a node's outputs as an editor wires them.
 *
 * routing.ts says where a node CAN go (what the validator and runtime
 * read); a port is the same output seen from an editor: a stable id that
 * survives reordering (an option's port is named by its line uid, a case's
 * by its row uid, an outcome by its name), the member path that holds the
 * target, and whether it is set. A Check has one port per outcome of its
 * MODEL (when the model is known), so an outcome the node does not route
 * yet shows as an open port instead of disappearing.
 *
 *   next          Line, Do, Call
 *   option:<l_>   each option of a Choice (include rows have no port)
 *   otherwise     a Choice's fallback
 *   case:<k_>     each Select case
 *   outcome:<n>   each outcome of a Check
 *   jump          a #uid Jump (a Jump to another conversation leaves the canvas)
 *
 * setPort() writes a target into a port (undefined clears it), returning a
 * new node. Nothing else in the editor knows which member a port lives in.
 */

import { at } from './diagnostics'
import { isLocalJump } from './routing'
import type { Node } from './types'

export type PortKind = 'next' | 'option' | 'otherwise' | 'case' | 'outcome' | 'jump'

export interface Port {
  id: string
  kind: PortKind
  /** path of the member holding the target, relative to the node */
  path: string
  target: string | undefined
  /** what the port is, for wires and tooltips: an option's text, a case's condition, an outcome's name */
  label: string
  /** the row the port sits on (Choice options: the option index; Select cases: the case index) */
  row?: number
  /** a port the validator requires to be set (an open required port is flow.missing_next) */
  required: boolean
}

/** A node's ports, in row order. `modelOutcomes`: the outcomes of a Check's model, when it is known. */
export function portsOf(node: Node, modelOutcomes?: readonly string[]): Port[] {
  switch (node.type) {
    case 'line': case 'do': case 'call':
      return [{ id: 'next', kind: 'next', path: 'next', target: node.next, label: 'next', required: true }]
    case 'choice': {
      const out: Port[] = []
      node.options.forEach((o, i) => {
        if ('include' in o) return
        out.push({ id: `option:${o.uid}`, kind: 'option', path: at(at('options', i), 'next'), target: o.next, label: o.text || `option ${i + 1}`, row: i, required: true })
      })
      out.push({ id: 'otherwise', kind: 'otherwise', path: 'otherwise', target: node.otherwise, label: 'otherwise', row: node.options.length, required: false })
      return out
    }
    case 'select':
      return node.cases.map((c, i) => ({ id: `case:${c.uid}`, kind: 'case', path: at(at('cases', i), 'next'), target: c.next, label: c.when ?? 'default', row: i, required: true }))
    case 'check': {
      const names = [...(modelOutcomes ?? []), ...Object.keys(node.outcomes ?? {}).filter(o => !modelOutcomes?.includes(o))]
      return names.map((name, i) => ({ id: `outcome:${name}`, kind: 'outcome', path: at('outcomes', name), target: node.outcomes?.[name], label: name, row: i, required: true }))
    }
    case 'jump':
      return isLocalJump(node.target) ? [{ id: 'jump', kind: 'jump', path: 'target', target: node.target.slice(1) || undefined, label: 'jump', required: true }] : []
    case 'end':
      return []
  }
}

/** A copy of `node` with port `id` routed to `target` (undefined clears it). Unknown ports leave it unchanged. */
export function setPort(node: Node, id: string, target: string | undefined): Node {
  switch (node.type) {
    case 'line': case 'do': case 'call':
      return id === 'next' ? withMember(node, 'next', target) : node
    case 'choice': {
      if (id === 'otherwise') return withMember(node, 'otherwise', target)
      if (!id.startsWith('option:')) return node
      const uid = id.slice('option:'.length)
      return { ...node, options: node.options.map(o => ('include' in o || o.uid !== uid ? o : withMember(o, 'next', target))) }
    }
    case 'select': {
      if (!id.startsWith('case:')) return node
      const uid = id.slice('case:'.length)
      return { ...node, cases: node.cases.map(c => (c.uid !== uid ? c : withMember(c, 'next', target))) }
    }
    case 'check': {
      if (!id.startsWith('outcome:')) return node
      const name = id.slice('outcome:'.length)
      const { [name]: _old, ...rest } = node.outcomes ?? {}
      const outcomes = target === undefined ? rest : { ...node.outcomes, [name]: target }
      return withMember(node, 'outcomes', Object.keys(outcomes).length ? outcomes : undefined)
    }
    case 'jump':
      return id === 'jump' && isLocalJump(node.target) ? { ...node, target: `#${target ?? ''}` } : node
    case 'end':
      return node
  }
}

/** The port a node continues through by default — where auto-connect wires a node created after it. */
export function firstOpenPort(node: Node, modelOutcomes?: readonly string[]): Port | undefined {
  const ports = portsOf(node, modelOutcomes)
  return ports.find(p => p.target === undefined && p.kind !== 'otherwise') ?? ports.find(p => p.target === undefined)
}

function withMember<T extends object, K extends string>(o: T, key: K, value: string | object | undefined): T {
  const { [key]: _old, ...rest } = o as Record<string, unknown>
  return (value === undefined ? rest : { ...o, [key]: value }) as T
}
