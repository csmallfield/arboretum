/*
 * bdf4/sites.ts — every place in a conversation that holds an expression,
 * a text, a name or a reference to another conversation.
 *
 * The validator type-checks these sites and the project index records which
 * variables, functions, commands and speakers they use. Both walk the same
 * list from here, so a new member that carries an expression is added in one
 * place and is then both checked and indexed.
 */

import { at } from './diagnostics'
import { isLocalJump } from './routing'
import { isOption } from './shapes'
import type { Action, ConversationFile, LineNode, Node, Option, Variant } from './types'

export type ExprRole = 'gate' | 'set_value' | 'command_arg' | 'call_arg' | 'call_partner' | 'check_input' | 'check_difficulty'

export type Site =
  /** `node` is absent for the dispatch block */
  | { k: 'expr'; role: ExprRole; src: string; path: string; node?: Node; action?: Action; arg?: string; option?: Option }
  | { k: 'text'; src: string; path: string; node: Node; line: Variant | Option }
  | { k: 'set_target'; name: string; path: string; node: Node; action: Action; actionPath: string }
  | { k: 'command'; name: string; path: string; node: Node; action: Action; actionPath: string }
  | { k: 'speaker'; name: string; path: string; node: LineNode }

export interface ActionSite { action: Action; path: string; node: Node }

export function nodePath(index: number): string {
  return at('nodes', index)
}

/** Every action list entry: node `do`, and option `do` inside choices. */
export function* actionsOf(conv: ConversationFile): Generator<ActionSite> {
  for (const [ni, node] of conv.nodes.entries()) {
    const np = nodePath(ni)
    for (const [ai, action] of (node.do ?? []).entries()) yield { action, path: at(at(np, 'do'), ai), node }
    if (node.type === 'choice') {
      for (const [oi, row] of node.options.entries()) {
        if (!isOption(row)) continue
        const op = at(at(np, 'options'), oi)
        for (const [ai, action] of (row.do ?? []).entries()) yield { action, path: at(at(op, 'do'), ai), node }
      }
    }
  }
}

export function* sitesOf(conv: ConversationFile): Generator<Site> {
  if (conv.dispatch?.when !== undefined) yield { k: 'expr', role: 'gate', src: conv.dispatch.when, path: 'dispatch.when' }

  for (const [ni, node] of conv.nodes.entries()) {
    const np = nodePath(ni)
    const gate = (src: string | undefined, path: string): Site[] => (src === undefined ? [] : [{ k: 'expr', role: 'gate', src, path, node }])
    yield* gate(node.when, at(np, 'when'))
    switch (node.type) {
      case 'line':
        yield { k: 'speaker', name: node.speaker, path: at(np, 'speaker'), node }
        for (const [vi, v] of node.variants.entries()) {
          const vp = at(at(np, 'variants'), vi)
          yield* gate(v.when, at(vp, 'when'))
          yield { k: 'text', src: v.text, path: at(vp, 'text'), node, line: v }
        }
        break
      case 'choice':
        for (const [oi, row] of node.options.entries()) {
          const op = at(at(np, 'options'), oi)
          if (isOption(row)) {
            if (row.when !== undefined) yield { k: 'expr', role: 'gate', src: row.when, path: at(op, 'when'), node, option: row }
            yield { k: 'text', src: row.text, path: at(op, 'text'), node, line: row }
          } else yield* gate(row.when, at(op, 'when'))
        }
        break
      case 'select':
        for (const [ci, c] of node.cases.entries()) yield* gate(c.when, at(at(at(np, 'cases'), ci), 'when'))
        break
      case 'check':
        yield { k: 'expr', role: 'check_input', src: node.input, path: at(np, 'input'), node }
        yield { k: 'expr', role: 'check_difficulty', src: node.difficulty, path: at(np, 'difficulty'), node }
        break
      case 'call': case 'jump':
        for (const [arg, src] of Object.entries(node.args ?? {})) yield { k: 'expr', role: 'call_arg', src, path: at(at(np, 'args'), arg), node, arg }
        if (node.partner !== undefined) yield { k: 'expr', role: 'call_partner', src: node.partner, path: at(np, 'partner'), node }
        break
    }
  }

  for (const { action, path, node } of actionsOf(conv)) {
    if (action.set !== undefined) {
      yield { k: 'set_target', name: action.set, path: at(path, 'set'), node, action, actionPath: path }
      if (action.to !== undefined) yield { k: 'expr', role: 'set_value', src: action.to, path: at(path, 'to'), node, action }
    }
    if (action.cmd !== undefined) {
      yield { k: 'command', name: action.cmd, path: at(path, 'cmd'), node, action, actionPath: path }
      for (const [arg, src] of Object.entries(action.args ?? {})) yield { k: 'expr', role: 'command_arg', src, path: at(at(path, 'args'), arg), node, action, arg }
    }
  }
}

/**
 * Every tag list of a conversation: the dispatch block's (bare dispatch tags) and each node's,
 * variant's and option's (namespaced tags), with its path.
 */
export function* tagListsOf(conv: ConversationFile): Generator<{ tags: string[]; path: string; dispatch: boolean; uid?: string }> {
  if (conv.dispatch) yield { tags: conv.dispatch.tags, path: 'dispatch.tags', dispatch: true, uid: conv.uid }
  for (const [ni, node] of conv.nodes.entries()) {
    const np = nodePath(ni)
    if (node.tags) yield { tags: node.tags, path: at(np, 'tags'), dispatch: false, uid: node.uid }
    if (node.type === 'line') {
      for (const [vi, v] of node.variants.entries()) if (v.tags) yield { tags: v.tags, path: at(at(at(np, 'variants'), vi), 'tags'), dispatch: false, uid: v.uid }
    }
    if (node.type === 'choice') {
      for (const [oi, row] of node.options.entries()) {
        if (isOption(row) && row.tags) yield { tags: row.tags, path: at(at(at(np, 'options'), oi), 'tags'), dispatch: false, uid: row.uid }
      }
    }
  }
}

export interface ConversationRef {
  kind: 'call' | 'jump' | 'include'
  /** conversation address */
  target: string
  path: string
  node: Node
}

/** Calls, cross-file jumps and include rows: the edges between conversations. */
export function* conversationRefsOf(conv: ConversationFile): Generator<ConversationRef> {
  for (const [ni, node] of conv.nodes.entries()) {
    const np = nodePath(ni)
    if (node.type === 'call') yield { kind: 'call', target: node.target, path: at(np, 'target'), node }
    if (node.type === 'jump' && !isLocalJump(node.target)) yield { kind: 'jump', target: node.target, path: at(np, 'target'), node }
    if (node.type === 'choice') {
      for (const [oi, row] of node.options.entries()) {
        if ('include' in row) yield { kind: 'include', target: row.include, path: at(at(at(np, 'options'), oi), 'include'), node }
      }
    }
  }
}

/** Every line (variant or option) of a conversation with its path. */
export function* linesOf(conv: ConversationFile): Generator<{ line: Variant | Option; node: Node; path: string }> {
  for (const [ni, node] of conv.nodes.entries()) {
    const np = nodePath(ni)
    if (node.type === 'line') for (const [vi, v] of node.variants.entries()) yield { line: v, node, path: at(at(np, 'variants'), vi) }
    if (node.type === 'choice') {
      for (const [oi, row] of node.options.entries()) if (isOption(row)) yield { line: row, node, path: at(at(np, 'options'), oi) }
    }
  }
}
